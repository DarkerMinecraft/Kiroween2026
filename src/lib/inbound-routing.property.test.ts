/**
 * Property tests for the pure inbound routing decision.
 *
 * Feature: protection-number-direct-dial
 */

import { describe, expect, it } from "vitest";
import fc from "fast-check";

import { INBOUND_ROUTES, decideInboundRoute, isUsablePersonalNumber } from "./inbound-routing";
import { normalizeToE164 } from "./phone";

const RUNS = { numRuns: 100 };
const REGION = "US" as const;

interface NumberParts {
  readonly area: string;
  readonly exchange: string;
  readonly line: string;
}

/** Valid US numbers (checked through normalizeToE164). */
const usNumberParts: fc.Arbitrary<NumberParts> = fc
  .record({
    area: fc.constantFrom("212", "415", "303", "646", "206", "312"),
    exchange: fc
      .tuple(fc.integer({ min: 2, max: 9 }), fc.integer({ min: 0, max: 99 }))
      .map(([first, rest]) => `${first}${String(rest).padStart(2, "0")}`),
    line: fc.integer({ min: 0, max: 9999 }).map((n) => String(n).padStart(4, "0")),
  })
  .filter((p) => normalizeToE164(`+1${p.area}${p.exchange}${p.line}`, REGION).ok);

const e164Of = (p: NumberParts): string => `+1${p.area}${p.exchange}${p.line}`;

/** Formatting variants that all normalize to the same E.164 value. */
const formatVariants = (p: NumberParts): string[] => [
  `+1${p.area}${p.exchange}${p.line}`,
  `+1 (${p.area}) ${p.exchange}-${p.line}`,
  `+1 ${p.area} ${p.exchange} ${p.line}`,
  `(${p.area}) ${p.exchange}-${p.line}`,
  `${p.area}-${p.exchange}-${p.line}`,
  `${p.area}${p.exchange}${p.line}`,
];

const variantOf = (p: NumberParts) =>
  fc.constantFrom(...formatVariants(p));

const hiddenCaller = fc.constantFrom(
  "",
  " ",
  "anonymous",
  "Anonymous",
  "unknown",
  "private",
  "+",
  "abc",
  "12",
  "+1 555",
);

/** Stored Personal_Numbers that are empty or not valid plus-prefixed E.164. */
const invalidPersonalNumber: fc.Arbitrary<string | null> = fc.oneof(
  fc.constant(null),
  fc.constant(""),
  fc.constant("   "),
  fc.constantFrom("not a number", "+", "+0", "+1", "+1212", "+12125550", "+999999999999999999"),
  fc.string({ maxLength: 12 }).filter((s) => !isUsablePersonalNumber(s)),
  // Valid digits but no plus prefix.
  usNumberParts.map((p) => `${p.area}${p.exchange}${p.line}`),
);

const listsContaining = (personal: NumberParts) =>
  fc.record({
    blocked: fc.array(usNumberParts, { maxLength: 4 }),
    saved: fc.array(usNumberParts, { maxLength: 4 }),
    blockPersonal: fc.boolean(),
    savePersonal: fc.boolean(),
  }).map(({ blocked, saved, blockPersonal, savePersonal }) => ({
    blockedNumbers: [...blocked, ...(blockPersonal ? [personal] : [])].map((p) => ({
      e164Number: e164Of(p),
    })),
    savedContacts: [...saved, ...(savePersonal ? [personal] : [])].map((p) => ({
      e164Number: e164Of(p),
      name: "Contact",
    })),
  }));

describe("inbound routing properties", () => {
  it("Feature: protection-number-direct-dial, Property 1: Loop_Call if and only if the numbers match", () => {
    // Validates: Requirements 5.1, 5.3, 5.5, 10.2
    fc.assert(
      fc.property(
        usNumberParts,
        usNumberParts,
        fc.boolean(),
        fc.boolean(),
        fc.nat({ max: 5 }),
        fc.nat({ max: 5 }),
        (personal, other, sameNumber, hidden, personalFmt, callerFmt) => {
          const caller = sameNumber ? personal : other;
          const rawCaller = hidden
            ? "anonymous"
            : formatVariants(caller)[callerFmt % 6];
          // Personal_Number is stored with a plus prefix (formats 0-2 are plus-prefixed).
          const storedPersonal = formatVariants(personal)[personalFmt % 3];

          return fc.assert(
            fc.property(listsContaining(personal), (lists) => {
              const decision = decideInboundRoute({
                rawCaller,
                personalNumber: storedPersonal,
                gateActive: true,
                defaultRegion: REGION,
                ...lists,
              });
              const callerNorm = normalizeToE164(rawCaller, REGION);
              const personalNorm = normalizeToE164(storedPersonal, REGION);
              const expectLoop =
                callerNorm.ok && personalNorm.ok && callerNorm.e164 === personalNorm.e164;
              expect(decision.route === INBOUND_ROUTES.loop).toBe(expectLoop);
              if (hidden) expect(decision.route).not.toBe(INBOUND_ROUTES.loop);
              if (decision.route === INBOUND_ROUTES.loop) {
                expect(decision.callerE164).toBe(e164Of(personal));
              }
            }),
            { numRuns: 3 },
          );
        },
      ),
      RUNS,
    );
  });

  it("Feature: protection-number-direct-dial, Property 2: invalid Personal_Number never reaches the Screener or a dial", () => {
    // Validates: Requirements 4.1
    fc.assert(
      fc.property(
        invalidPersonalNumber,
        fc.oneof(hiddenCaller, usNumberParts.chain(variantOf)),
        fc.array(usNumberParts, { maxLength: 3 }),
        fc.array(usNumberParts, { maxLength: 3 }),
        (personalNumber, rawCaller, blocked, saved) => {
          const decision = decideInboundRoute({
            rawCaller,
            personalNumber,
            gateActive: true,
            defaultRegion: REGION,
            blockedNumbers: blocked.map((p) => ({ e164Number: e164Of(p) })),
            savedContacts: saved.map((p) => ({ e164Number: e164Of(p), name: "Contact" })),
          });
          expect(decision.route).toBe(INBOUND_ROUTES.personalNumberMissing);
          expect(decision).not.toHaveProperty("contact");
          expect(decision).not.toHaveProperty("classification");
        },
      ),
      RUNS,
    );
  });

  it("Feature: protection-number-direct-dial, Property 4: direct dial and forwarded calls route identically", () => {
    // Validates: Requirements 1.1, 7.1, 10.4
    const webhook = (kind: "direct" | "forwarded", to: string, from: string) => ({
      event: "calling.call.receive",
      call: {
        to,
        from,
        direction: "inbound",
        ...(kind === "forwarded"
          ? { headers: [{ name: "Diversion", value: "<sip:+15550000000>" }] }
          : {}),
      },
      vars: kind === "forwarded" ? { forwarded: true } : {},
    });
    // Routing may read only call.from from the webhook.
    const callerOf = (payload: ReturnType<typeof webhook>) => payload.call.from;

    fc.assert(
      fc.property(
        usNumberParts,
        usNumberParts.chain(variantOf),
        fc.oneof(hiddenCaller, usNumberParts.chain(variantOf)),
        fc.boolean(),
        fc.oneof(invalidPersonalNumber, usNumberParts.map(e164Of)),
        fc.array(usNumberParts, { maxLength: 3 }),
        fc.array(usNumberParts, { maxLength: 3 }),
        (protection, _unused, from, gateActive, personalNumber, blocked, saved) => {
          const to = e164Of(protection);
          const base = {
            personalNumber,
            gateActive,
            defaultRegion: REGION,
            blockedNumbers: blocked.map((p) => ({ e164Number: e164Of(p) })),
            savedContacts: saved.map((p) => ({ e164Number: e164Of(p), name: "Contact" })),
          };
          const direct = decideInboundRoute({
            ...base,
            rawCaller: callerOf(webhook("direct", to, from)),
          });
          const forwarded = decideInboundRoute({
            ...base,
            rawCaller: callerOf(webhook("forwarded", to, from)),
          });
          expect(forwarded).toEqual(direct);
        },
      ),
      RUNS,
    );
  });
});
