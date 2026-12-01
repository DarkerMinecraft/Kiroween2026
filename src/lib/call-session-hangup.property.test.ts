import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

// In-memory Call_Session table with an atomic conditional `updateMany`
// (synchronous body, like a single SQL UPDATE ... WHERE). No network.
const { rows, updateMany } = vi.hoisted(() => {
  interface Row {
    id: string;
    outcome: string | null;
    endedAt: Date | null;
  }
  const rows = new Map<string, Row>();
  const updateMany = vi.fn(
    async ({ where, data }: { where: { id: string; outcome: null }; data: Partial<Row> }) => {
      const row = rows.get(where.id);
      if (!row || row.outcome !== where.outcome) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },
  );
  return { rows, updateMany };
});

vi.mock("@/lib/prisma", () => ({ prisma: { callSession: { updateMany } } }));

import {
  CALLER_HUNG_UP_WHISPER,
  claimOutcome,
  resolveHangupOutcome,
  type HangupEvent,
  type HangupResolution,
} from "./call-session";
import { CALL_OUTCOMES } from "./constants";

const callerEvents = ["caller_leg_ended", "conference_empty_before_senior"] as const;
const seniorSideEvents = [
  "senior_leg_ended",
  "senior_dial_timeout",
  "senior_dial_failed",
] as const;

const stateArb = fc
  .record({ seniorJoined: fc.boolean(), seniorLegAnswered: fc.boolean() })
  // A Senior who joined the Conference necessarily answered the leg.
  .filter((s) => !s.seniorJoined || s.seniorLegAnswered)
  .map((s) => ({ ...s, endedAt: null }));

const eventArb: fc.Arbitrary<HangupEvent> = fc
  .constantFrom(...callerEvents, ...seniorSideEvents, "senior_leg_answered" as const)
  .map((type) => ({ type }));

// Feature: live-call-protection, Property 5: Call_Session hang-up outcome is a
// pure function of join order and leg state.
// **Validates: Requirements 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.12**
describe("Property 5: hang-up outcome is a pure function of join order and leg state", () => {
  it("is deterministic for any state and event", () => {
    fc.assert(
      fc.property(stateArb, eventArb, (state, event) => {
        expect(resolveHangupOutcome(state, event)).toEqual(resolveHangupOutcome(state, event));
      }),
    );
  });

  it("caller-side events: caller_hung_up before join, connected after join", () => {
    fc.assert(
      fc.property(stateArb, fc.constantFrom(...callerEvents), (state, type) => {
        const r = resolveHangupOutcome(state, { type });
        expect(r.outcome).toBe(
          state.seniorJoined ? CALL_OUTCOMES.connected : CALL_OUTCOMES.callerHungUp,
        );
        expect(r.endSeniorLeg).toBe(true);
        expect(r.endCallerLeg).toBe(false);
        expect(r.endFamilyLegs).toBe(state.seniorJoined);
      }),
    );
  });

  it("whispers 'The caller hung up.' only when the Senior leg answered", () => {
    fc.assert(
      fc.property(stateArb, fc.constantFrom(...callerEvents), (state, type) => {
        const r = resolveHangupOutcome(state, { type });
        const expected =
          state.seniorJoined || state.seniorLegAnswered ? CALLER_HUNG_UP_WHISPER : null;
        expect(r.whisperToSenior).toBe(expected);
      }),
    );
  });

  it("senior-side events before join give senior_no_answer and end only the Caller", () => {
    fc.assert(
      fc.property(stateArb, fc.constantFrom(...seniorSideEvents), (state, type) => {
        const r = resolveHangupOutcome({ ...state, seniorJoined: false }, { type });
        expect(r).toEqual<HangupResolution>({
          outcome: CALL_OUTCOMES.seniorNoAnswer,
          whisperToSenior: null,
          endSeniorLeg: false,
          endFamilyLegs: false,
          endCallerLeg: true,
        });
      }),
    );
  });

  it("senior leg ending after join gives connected and ends every other leg", () => {
    fc.assert(
      fc.property(fc.boolean(), (answered) => {
        const r = resolveHangupOutcome(
          { seniorJoined: true, seniorLegAnswered: answered, endedAt: null },
          { type: "senior_leg_ended" },
        );
        expect(r.outcome).toBe(CALL_OUTCOMES.connected);
        expect(r.endCallerLeg).toBe(true);
        expect(r.endFamilyLegs).toBe(true);
        expect(r.endSeniorLeg).toBe(false);
      }),
    );
  });

  it("dial timeout/failure after join is a no-op", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.constantFrom("senior_dial_timeout", "senior_dial_failed" as const),
        (answered, type) => {
          const r = resolveHangupOutcome(
            { seniorJoined: true, seniorLegAnswered: answered, endedAt: null },
            { type } as HangupEvent,
          );
          expect(r.outcome).toBeNull();
          expect(r.endCallerLeg).toBe(false);
        },
      ),
    );
  });

  it("senior_leg_answered never assigns an outcome or ends a leg", () => {
    fc.assert(
      fc.property(stateArb, (state) => {
        const r = resolveHangupOutcome(state, { type: "senior_leg_answered" });
        expect(r.outcome).toBeNull();
        expect(r.whisperToSenior).toBeNull();
        expect(r.endSeniorLeg || r.endFamilyLegs || r.endCallerLeg).toBe(false);
      }),
    );
  });

  it("the Caller leg is ended only on senior_no_answer or after the Senior joined", () => {
    fc.assert(
      fc.property(stateArb, eventArb, (state, event) => {
        const r = resolveHangupOutcome(state, event);
        if (r.endCallerLeg) {
          expect(
            r.outcome === CALL_OUTCOMES.seniorNoAnswer ||
              (r.outcome === CALL_OUTCOMES.connected && state.seniorJoined),
          ).toBe(true);
        }
      }),
    );
  });
});

// Handler model used by the routes: claim first, act only if the claim wins.
const handleEvent = async (
  id: string,
  state: { seniorJoined: boolean; seniorLegAnswered: boolean },
  event: HangupEvent,
  actions: string[],
) => {
  const resolution = resolveHangupOutcome({ ...state, endedAt: null }, event);
  if (!resolution.outcome) return;
  if (!(await claimOutcome(id, resolution.outcome))) return;
  actions.push(`${event.type}:${resolution.outcome}`);
};

// Feature: live-call-protection, Property 11: Exactly one terminal outcome is
// ever claimed per Call_Session.
// **Validates: Requirements 5.12, 20.18**
describe("Property 11: exactly one terminal outcome is claimed per Call_Session", () => {
  beforeEach(() => {
    rows.clear();
    updateMany.mockClear();
  });

  it("exactly one of two racing events wins, in any interleaving", async () => {
    await fc.assert(
      fc.asyncProperty(
        stateArb.filter((s) => !s.seniorJoined || s.seniorLegAnswered),
        fc.constantFrom(...callerEvents),
        fc.constantFrom(...seniorSideEvents),
        fc.boolean(),
        fc.boolean(),
        async (state, callerType, seniorType, callerFirst, concurrent) => {
          rows.set("cs", { id: "cs", outcome: null, endedAt: null });
          const actions: string[] = [];
          const a = (): Promise<void> =>
            handleEvent("cs", state, { type: callerType }, actions);
          const b = (): Promise<void> =>
            handleEvent("cs", state, { type: seniorType }, actions);
          const [first, second] = callerFirst ? [a, b] : [b, a];
          if (concurrent) await Promise.all([first(), second()]);
          else {
            await first();
            await second();
          }

          const row = rows.get("cs")!;
          // Both events resolve to an outcome here, so exactly one action ran.
          const contenders = [callerType, seniorType].filter(
            (t) =>
              resolveHangupOutcome({ ...state, endedAt: null }, { type: t }).outcome !== null,
          );
          expect(actions).toHaveLength(contenders.length > 0 ? 1 : 0);
          expect(row.outcome).not.toBeNull();
          expect(actions[0].endsWith(`:${row.outcome}`)).toBe(true);
        },
      ),
    );
  });

  it("a second claim never overwrites the stored outcome or endedAt", async () => {
    const outcomes = Object.values(CALL_OUTCOMES);
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...outcomes),
        fc.array(fc.constantFrom(...outcomes), { minLength: 1, maxLength: 6 }),
        async (first, rest) => {
          rows.set("cs", { id: "cs", outcome: null, endedAt: null });
          const firstAt = new Date(1_000);
          expect(await claimOutcome("cs", first, firstAt)).toBe(true);
          for (const o of rest) expect(await claimOutcome("cs", o, new Date(2_000))).toBe(false);
          expect(rows.get("cs")).toEqual({ id: "cs", outcome: first, endedAt: firstAt });
        },
      ),
    );
  });

  it("claims are scoped to one session", async () => {
    rows.set("a", { id: "a", outcome: null, endedAt: null });
    rows.set("b", { id: "b", outcome: null, endedAt: null });
    expect(await claimOutcome("a", CALL_OUTCOMES.connected)).toBe(true);
    expect(rows.get("b")!.outcome).toBeNull();
    expect(await claimOutcome("b", CALL_OUTCOMES.callerHungUp)).toBe(true);
  });

  it("guards the write with outcome IS NULL in a single updateMany", async () => {
    rows.set("cs", { id: "cs", outcome: null, endedAt: null });
    await claimOutcome("cs", CALL_OUTCOMES.connected);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0][0].where).toEqual({ id: "cs", outcome: null });
  });
});

// Requirement 20.16
describe("Req 20.16: Caller hang-up scenarios", () => {
  it("hang-up before the Senior joined gives caller_hung_up", () => {
    const r = resolveHangupOutcome(
      { seniorJoined: false, seniorLegAnswered: false, endedAt: null },
      { type: "caller_leg_ended" },
    );
    expect(r.outcome).toBe("caller_hung_up");
  });

  it("hang-up after the Senior joined whispers, ends all legs, gives connected", () => {
    const r = resolveHangupOutcome(
      { seniorJoined: true, seniorLegAnswered: true, endedAt: null },
      { type: "caller_leg_ended" },
    );
    expect(r.whisperToSenior).toBe("The caller hung up.");
    expect(r.endSeniorLeg).toBe(true);
    expect(r.endFamilyLegs).toBe(true);
    expect(r.outcome).toBe("connected");
  });
});
