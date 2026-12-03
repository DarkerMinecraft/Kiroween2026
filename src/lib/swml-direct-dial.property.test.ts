import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { decideInboundRoute, INBOUND_ROUTES, type InboundRouteDecision } from "./inbound-routing";
import { normalizeToE164 } from "./phone";
import {
  SAVED_CONTACT_CONNECT_TIMEOUT_SECONDS,
  buildForwardingInactiveSwml,
  buildKnownContactConnectSwml,
  buildLoopCallSwml,
  buildSeniorUnavailableSwml,
  type SwmlDocument,
} from "./swml";

// All numbers below are fake.
const RUNS = { numRuns: 100 };
const DEFAULT_REGION = "US" as const;
const DIAL_VERBS = ["connect", "ai", "ai_sidecar", "join_conference"] as const;

/** Same bare-hangup document the inbound route returns for a Blocked_Number (route-local builder). */
const blockedSwml = (): SwmlDocument => ({
  version: "1.0.0",
  sections: { main: [{ hangup: {} }] },
});

const usNumber = fc
  .tuple(
    fc.constantFrom("212", "415", "303", "617", "206", "312", "404", "713"),
    fc.integer({ min: 2, max: 9 }),
    fc.integer({ min: 20, max: 99 }),
    fc.integer({ min: 1000, max: 9999 }),
  )
  .map(([area, a, b, d]) => `+1${area}${a}${b}${d}`)
  .filter((n) => normalizeToE164(n, DEFAULT_REGION).ok);

const distinctNumbers = fc.tuple(usNumber, usNumber, usNumber).filter(([a, b, c]) => a !== b && a !== c && b !== c);

const verbsOf = (doc: SwmlDocument): string[] => doc.sections.main.flatMap((i) => Object.keys(i));

const verbCount = (doc: SwmlDocument, verb: string): number =>
  verbsOf(doc).filter((v) => v === verb).length;

/** Collects the dotted path of every string leaf that contains `needle`. */
const findPaths = (node: unknown, needle: string, path = "$"): string[] => {
  if (typeof node === "string") return node.includes(needle) ? [path] : [];
  if (Array.isArray(node)) return node.flatMap((v, i) => findPaths(v, needle, `${path}[${i}]`));
  if (node && typeof node === "object") {
    return Object.entries(node).flatMap(([k, v]) => findPaths(v, needle, `${path}.${k}`));
  }
  return [];
};

type TerminalRoute = "gate_inactive" | "personal_number_missing" | "loop" | "blocked";

const swmlForRoute = (decision: InboundRouteDecision): SwmlDocument => {
  switch (decision.route) {
    case INBOUND_ROUTES.gateInactive:
      return buildForwardingInactiveSwml();
    case INBOUND_ROUTES.personalNumberMissing:
      return buildSeniorUnavailableSwml();
    case INBOUND_ROUTES.loop:
      return buildLoopCallSwml();
    case INBOUND_ROUTES.blocked:
      return blockedSwml();
    default:
      throw new Error(`not a terminal route: ${decision.route}`);
  }
};

interface Scenario {
  readonly expected: TerminalRoute;
  readonly decision: InboundRouteDecision;
  readonly personal: string;
}

const terminalScenario = fc
  .tuple(
    distinctNumbers,
    fc.constantFrom<TerminalRoute>("gate_inactive", "personal_number_missing", "loop", "blocked"),
    fc.constantFrom("", "   ", "not-a-number", "5550100", "+", "+999"),
  )
  .map(([[personal, caller, other], expected, badPersonal]): Scenario => {
    const base = {
      defaultRegion: DEFAULT_REGION,
      gateActive: true,
      personalNumber: personal as string | null,
      rawCaller: caller,
      blockedNumbers: [{ e164Number: other }],
      savedContacts: [{ e164Number: other }],
    };
    const input =
      expected === "gate_inactive"
        ? { ...base, gateActive: false }
        : expected === "personal_number_missing"
          ? { ...base, personalNumber: badPersonal }
          : expected === "loop"
            ? { ...base, rawCaller: personal, blockedNumbers: [{ e164Number: personal }], savedContacts: [{ e164Number: personal }] }
            : { ...base, blockedNumbers: [{ e164Number: caller }] };
    return { expected, decision: decideInboundRoute(input), personal };
  });

describe("swml direct dial properties", () => {
  it("Feature: protection-number-direct-dial, Property 3: Terminal routes never dial", () => {
    // Validates: Requirements 1.4, 1.6, 4.1, 5.1, 9.2
    fc.assert(
      fc.property(terminalScenario, ({ expected, decision }) => {
        expect(decision.route).toBe(expected);
        const doc = swmlForRoute(decision);
        const verbs = verbsOf(doc);
        for (const verb of DIAL_VERBS) expect(verbs).not.toContain(verb);
        expect(JSON.stringify(doc)).not.toMatch(/"(connect|ai|ai_sidecar|join_conference)"\s*:/);
      }),
      RUNS,
    );
  });

  it("Feature: protection-number-direct-dial, Property 5: Saved_Contact bridge is bounded and AI-free", () => {
    // Validates: Requirements 1.3, 3.1, 9.3
    fc.assert(
      fc.property(
        distinctNumbers,
        fc.stringMatching(/^[a-z0-9]{8,24}$/),
        ([personal, callerId], recordId) => {
          const unreachableUrl = `https://example.test/api/telephony/unreachable?record=${recordId}&token=fake`;
          const doc = buildKnownContactConnectSwml({
            personalNumberE164: personal,
            callerIdE164: callerId,
            unreachableUrl,
          });
          expect(verbCount(doc, "connect")).toBe(1);
          expect(verbCount(doc, "ai")).toBe(0);
          expect(verbCount(doc, "ai_sidecar")).toBe(0);
          expect(JSON.stringify(doc)).not.toMatch(/"(ai|ai_sidecar)"\s*:/);

          const connect = doc.sections.main.find((i) => "connect" in i)?.connect as {
            to: string;
            timeout: number;
            result: { failed: Array<{ transfer: { dest: string } }> };
          };
          expect(connect.to).toBe(personal);
          expect(connect.timeout).toBe(30);
          expect(SAVED_CONTACT_CONNECT_TIMEOUT_SECONDS).toBe(30);
          expect(connect.result.failed).toEqual([{ transfer: { dest: unreachableUrl } }]);
        },
      ),
      RUNS,
    );
  });

  it("Feature: protection-number-direct-dial, Property 6: The Personal_Number is not exposed to the Caller", () => {
    // Validates: Requirements 1.5, 2.3, 10.3
    fc.assert(
      fc.property(
        distinctNumbers,
        fc.stringMatching(/^[a-z0-9]{8,24}$/),
        ([personal, callerId], recordId) => {
          // Every route other than `saved`.
          for (const doc of [
            buildForwardingInactiveSwml(),
            buildSeniorUnavailableSwml(),
            buildLoopCallSwml(),
            blockedSwml(),
          ]) {
            expect(JSON.stringify(doc)).not.toContain(personal);
          }

          // `saved`: the number appears only as connect.to.
          const doc = buildKnownContactConnectSwml({
            personalNumberE164: personal,
            callerIdE164: callerId,
            unreachableUrl: `https://example.test/api/telephony/unreachable?record=${recordId}&token=fake`,
          });
          expect(findPaths(doc, personal)).toEqual(["$.sections.main[1].connect.to"]);
          const connect = doc.sections.main[1].connect as { from: string };
          expect(connect.from).not.toBe(personal);
        },
      ),
      RUNS,
    );
  });
});
