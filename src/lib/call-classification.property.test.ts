import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifyCaller, type CallerClassification } from "./call-classification";
import { normalizeToE164 } from "./phone";
import {
  buildForwardingInactiveSwml,
  buildKnownContactConnectSwml,
  buildUnknownCallerScreeningSwml,
  type SwmlDocument,
} from "./swml";

// Feature: live-call-protection
//
// Property 1: Blocked numbers never reach the Personal_Number
// Property 2: Saved_Contact calls carry no AI verb
// Property 3: Caller classification is total and mutually exclusive
//
// Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 1.8, 6.7, 20.1, 20.2

const PERSONAL_NUMBER = "+19995550100";
const POST_PROMPT_URL = "https://example.test/report";

/** Valid US E.164 numbers (real area codes, so libphonenumber accepts them). */
const e164Arb: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom("212", "303", "415", "202", "650", "312"),
    fc.integer({ min: 2, max: 9 }),
    fc.integer({ min: 0, max: 999999 }),
  )
  .map(([area, first, rest]) => `+1${area}${first}${String(rest).padStart(6, "0")}`)
  .filter((value) => value !== PERSONAL_NUMBER);

const numberSetArb = fc.uniqueArray(e164Arb, { maxLength: 6 });

const toEntries = (numbers: readonly string[]) =>
  numbers.map((e164Number) => ({ e164Number }));

/** Mirrors the routing decision: which SWML a classification produces. */
const swmlFor = (classification: CallerClassification): SwmlDocument => {
  switch (classification.callerClass) {
    case "saved":
      return buildKnownContactConnectSwml({
        personalNumberE164: PERSONAL_NUMBER,
        callerIdE164: "+15125550100",
        unreachableUrl: "https://example.invalid/unreachable",
      });
    case "blocked":
      return buildForwardingInactiveSwml();
    case "unknown":
      return buildUnknownCallerScreeningSwml({ postPromptUrl: POST_PROMPT_URL, connectCallUrl: POST_PROMPT_URL });
  }
};

const verbs = (doc: SwmlDocument): string[] =>
  doc.sections.main.flatMap((instruction) => Object.keys(instruction));

const targetsPersonalNumber = (doc: SwmlDocument): boolean =>
  doc.sections.main.some((instruction) =>
    ["connect", "dial"].some(
      (verb) => verb in instruction && JSON.stringify(instruction[verb]).includes(PERSONAL_NUMBER),
    ),
  );

describe("Property 1: Blocked numbers never reach the Personal_Number", () => {
  it("a caller drawn from the blocked set (also saved or not) never produces a connect/dial to the Personal_Number", () => {
    fc.assert(
      fc.property(
        numberSetArb.filter((set) => set.length > 0),
        numberSetArb,
        fc.nat(),
        fc.boolean(),
        (blocked, extraSaved, pick, alsoSaved) => {
          const caller = blocked[pick % blocked.length];
          const saved = alsoSaved ? [...extraSaved, caller] : extraSaved;
          const classification = classifyCaller({
            rawNumber: caller,
            defaultRegion: "US",
            blockedNumbers: toEntries(blocked),
            savedContacts: toEntries(saved),
          });
          expect(classification.callerClass).toBe("blocked");
          expect(targetsPersonalNumber(swmlFor(classification))).toBe(false);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("Property 2: Saved_Contact calls carry no AI verb", () => {
  it("a saved, non-blocked caller gets SWML without ai or ai_sidecar", () => {
    fc.assert(
      fc.property(
        numberSetArb.filter((set) => set.length > 0),
        numberSetArb,
        fc.nat(),
        (saved, blockedCandidates, pick) => {
          const caller = saved[pick % saved.length];
          const blocked = blockedCandidates.filter((value) => value !== caller);
          const classification = classifyCaller({
            rawNumber: caller,
            defaultRegion: "US",
            blockedNumbers: toEntries(blocked),
            savedContacts: toEntries(saved),
          });
          expect(classification.callerClass).toBe("saved");
          const doc = swmlFor(classification);
          const used = verbs(doc);
          expect(used).not.toContain("ai");
          expect(used).not.toContain("ai_sidecar");
          expect(JSON.stringify(doc)).not.toMatch(/"ai(_sidecar)?"/);
          expect(targetsPersonalNumber(doc)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("Property 3: Caller classification is total and mutually exclusive", () => {
  const rawNumberArb = fc.oneof(e164Arb, fc.string({ maxLength: 20 }));

  it("yields exactly one class, blocked wins on overlap, and unnormalizable input is unknown with raw preserved", () => {
    fc.assert(
      fc.property(rawNumberArb, numberSetArb, numberSetArb, (rawNumber, blocked, saved) => {
        const classification = classifyCaller({
          rawNumber,
          defaultRegion: "US",
          blockedNumbers: toEntries(blocked),
          savedContacts: toEntries(saved),
        });
        expect(["blocked", "saved", "unknown"]).toContain(classification.callerClass);

        const normalized = normalizeToE164(rawNumber, "US");
        if (!normalized.ok) {
          expect(classification.callerClass).toBe("unknown");
          if (classification.callerClass === "unknown") {
            expect(classification.rawNumber).toBe(rawNumber);
            expect(classification.normalizationFailed).toBe(true);
          }
          return;
        }
        const inBlocked = blocked.includes(normalized.e164);
        const inSaved = saved.includes(normalized.e164);
        const expected = inBlocked ? "blocked" : inSaved ? "saved" : "unknown";
        expect(classification.callerClass).toBe(expected);
      }),
      { numRuns: 200 },
    );
  });

  it("a number in both sets is always blocked", () => {
    fc.assert(
      fc.property(e164Arb, numberSetArb, numberSetArb, (caller, blocked, saved) => {
        const classification = classifyCaller({
          rawNumber: caller,
          defaultRegion: "US",
          blockedNumbers: toEntries([...blocked, caller]),
          savedContacts: toEntries([...saved, caller]),
        });
        expect(classification.callerClass).toBe("blocked");
      }),
      { numRuns: 100 },
    );
  });
});
