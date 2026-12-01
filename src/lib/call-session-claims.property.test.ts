import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

// In-memory Call_Session table with an atomic conditional `updateMany`
// (synchronous body, like a single SQL UPDATE ... WHERE).
const { rows, prismaMock } = vi.hoisted(() => {
  interface Row {
    id: string;
    lastWarnAt: Date | null;
    lastReplyAt: Date | null;
    alertCallPlaced: boolean;
    outcome: string | null;
    endedAt: Date | null;
  }
  const rows = new Map<string, Row>();

  const same = (a: unknown, b: unknown): boolean =>
    a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;

  const matchField = (value: unknown, cond: unknown): boolean => {
    if (cond !== null && typeof cond === "object" && !(cond instanceof Date)) {
      const { lt, lte } = cond as { lt?: Date; lte?: Date };
      if (!(value instanceof Date)) return false;
      if (lt !== undefined) return value.getTime() < lt.getTime();
      return lte !== undefined && value.getTime() <= lte.getTime();
    }
    return same(value, cond);
  };

  const matches = (row: Row, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (key === "OR") {
        return (cond as Record<string, unknown>[]).some((w) => matches(row, w));
      }
      return matchField((row as unknown as Record<string, unknown>)[key], cond);
    });

  const prismaMock = {
    callSession: {
      updateMany: vi.fn(
        async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
          const row = rows.get(where.id as string);
          if (!row || !matches(row, where)) return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        },
      ),
    },
  };
  return { rows, prismaMock };
});

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import {
  claimAlertCallSlot,
  claimReplyCooldown,
  claimWarnSeniorCooldown,
  releaseAlertCallSlot,
  rollbackReplyCooldown,
  rollbackWarnSeniorCooldown,
} from "./call-session";
import { ADVICE_SENTENCES, WHISPER_COOLDOWN_MS } from "./constants";
import { isWithinCooldown } from "./cooldown";
import { buildWarningWhisper, WARNING_PREFIX } from "./whisper";

const seed = (id: string) =>
  rows.set(id, {
    id,
    lastWarnAt: null,
    lastReplyAt: null,
    alertCallPlaced: false,
    outcome: null,
    endedAt: null,
  });

const BASE = Date.UTC(2026, 0, 1);
const at = (ms: number) => new Date(BASE + ms);

beforeEach(() => {
  rows.clear();
  prismaMock.callSession.updateMany.mockClear();
});

// Property 7: Whisper_Cooldowns are per-session, per-tool, and independent.
// **Validates: Requirements 8.5, 8.9, 8.10, 8.11, 8.12, 8.13, 20.14**
describe("Property 7: per-session, per-tool cooldowns", () => {
  const callArb = fc.record({
    session: fc.constantFrom("s1", "s2", "s3"),
    tool: fc.constantFrom("warn", "reply"),
    t: fc.integer({ min: 0, max: 60_000 }),
  });

  it("accepted whispers are spaced by the cooldown; skips never reset the clock; sessions never interact", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(callArb, { maxLength: 40 }), async (calls) => {
        rows.clear();
        ["s1", "s2", "s3"].forEach(seed);
        // Monotonic time, as real webhook arrivals are.
        const sorted = [...calls].sort((a, b) => a.t - b.t);
        const accepted: Record<string, number[]> = {};
        const model: Record<string, number | null> = {};

        for (const c of sorted) {
          const key = `${c.session}:${c.tool}`;
          const cooldown =
            c.tool === "warn" ? WHISPER_COOLDOWN_MS.warnSenior : WHISPER_COOLDOWN_MS.replyToSenior;
          const last = model[key] ?? null;
          const expected = !isWithinCooldown(
            at(c.t),
            last === null ? null : at(last),
            cooldown,
          );
          const got =
            c.tool === "warn"
              ? await claimWarnSeniorCooldown(c.session, at(c.t))
              : await claimReplyCooldown(c.session, at(c.t));
          // Outcome depends only on this session+tool's own accepted history.
          expect(got).toBe(expected);
          if (got) {
            model[key] = c.t;
            (accepted[key] ??= []).push(c.t);
          }
        }

        for (const [key, times] of Object.entries(accepted)) {
          const min = key.endsWith("warn")
            ? WHISPER_COOLDOWN_MS.warnSenior
            : WHISPER_COOLDOWN_MS.replyToSenior;
          for (let i = 1; i < times.length; i++) {
            expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(min);
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  it("warn and reply cooldowns are independent in one session", async () => {
    seed("s1");
    expect(await claimWarnSeniorCooldown("s1", at(0))).toBe(true);
    expect(await claimReplyCooldown("s1", at(0))).toBe(true);
    expect(await claimWarnSeniorCooldown("s1", at(1_000))).toBe(false);
    expect(await claimReplyCooldown("s1", at(1_000))).toBe(false);
  });

  // Req 8.9 / 9.7: only a call LESS than the gap after the last whisper is skipped,
  // so exactly the gap later is accepted.
  it("boundary: one ms short of the cooldown is skipped; exactly the cooldown is accepted", async () => {
    for (const [claim, gap] of [
      [claimWarnSeniorCooldown, WHISPER_COOLDOWN_MS.warnSenior],
      [claimReplyCooldown, WHISPER_COOLDOWN_MS.replyToSenior],
    ] as const) {
      rows.clear();
      seed("s1");
      expect(await claim("s1", at(4))).toBe(true);
      expect(await claim("s1", at(4 + gap - 1))).toBe(false);
      expect(await claim("s1", at(4 + gap))).toBe(true);
    }
  });

  it("regression: reply claims exactly 4000 ms apart are both accepted", async () => {
    seed("s1");
    expect(WHISPER_COOLDOWN_MS.replyToSenior).toBe(4_000);
    expect(await claimReplyCooldown("s1", at(4))).toBe(true);
    expect(await claimReplyCooldown("s1", at(4_004))).toBe(true);
  });
});

// Going-along gap: when the Senior is going along, the minimum gap is shorter.
describe("warn_senior going-along gap", () => {
  const goingAlong = WHISPER_COOLDOWN_MS.warnSeniorGoingAlong;

  it("is 4 seconds, shorter than the normal gap", () => {
    expect(goingAlong).toBe(4_000);
    expect(goingAlong).toBeLessThan(WHISPER_COOLDOWN_MS.warnSenior);
  });

  it("a second warning 4s+ after the first is claimed when going along and skipped otherwise", async () => {
    seed("s1");
    expect(await claimWarnSeniorCooldown("s1", at(0))).toBe(true);
    expect(await claimWarnSeniorCooldown("s1", at(goingAlong + 1), WHISPER_COOLDOWN_MS.warnSenior)).toBe(false);
    expect(await claimWarnSeniorCooldown("s1", at(goingAlong + 1), goingAlong)).toBe(true);
  });

  it("is skipped inside the shorter gap and accepted exactly at it", async () => {
    seed("s1");
    expect(await claimWarnSeniorCooldown("s1", at(0), goingAlong)).toBe(true);
    expect(await claimWarnSeniorCooldown("s1", at(goingAlong - 1), goingAlong)).toBe(false);
    expect(await claimWarnSeniorCooldown("s1", at(goingAlong), goingAlong)).toBe(true);
  });

  it("concurrent claims with the shorter gap still yield exactly one true", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 2, max: 25 }), async (n) => {
        rows.clear();
        seed("s1");
        const results = await Promise.all(
          Array.from({ length: n }, () => claimWarnSeniorCooldown("s1", at(5_000), goingAlong)),
        );
        expect(results.filter(Boolean)).toHaveLength(1);
      }),
    );
  });
});

// Req 20.17: a repeat warn_senior after the cooldown plays a second Warning_Whisper
// with no firmer code-side prefix.
describe("Req 20.17: repeat warn_senior after cooldown", () => {
  it("is claimed again and the whisper text is the same builder output, unprefixed", async () => {
    seed("s1");
    const scheme = "They asked for gift cards";
    const input = { scheme, why: "That is a scam sign", advice: "dont_pay" };
    expect(await claimWarnSeniorCooldown("s1", at(0))).toBe(true);
    const first = buildWarningWhisper(input);
    expect(await claimWarnSeniorCooldown("s1", at(WHISPER_COOLDOWN_MS.warnSenior + 1))).toBe(true);
    const second = buildWarningWhisper(input);
    expect(second).toBe(first);
    // Only the standard prefix: no firmer wording is added for a repeat warning.
    expect(second).toBe(`${WARNING_PREFIX}${scheme}. That is a scam sign. ${ADVICE_SENTENCES.dont_pay}`);
  });
});

// Property 12: claims are exactly-once under concurrency.
// **Validates: Requirements 9.7, 9.8, 9.9, 9.10, 9.11, 11.5, 20.15, 20.19**
describe("Property 12: exactly-once claims", () => {
  const nArb = fc.integer({ min: 1, max: 25 });

  it("concurrent warn claims in one window yield exactly one true", async () => {
    await fc.assert(
      fc.asyncProperty(nArb, async (n) => {
        rows.clear();
        seed("s1");
        const results = await Promise.all(
          Array.from({ length: n }, () => claimWarnSeniorCooldown("s1", at(5_000))),
        );
        expect(results.filter(Boolean)).toHaveLength(1);
      }),
    );
  });

  it("concurrent reply claims in one window yield exactly one true", async () => {
    await fc.assert(
      fc.asyncProperty(nArb, async (n) => {
        rows.clear();
        seed("s1");
        const results = await Promise.all(
          Array.from({ length: n }, () => claimReplyCooldown("s1", at(5_000))),
        );
        expect(results.filter(Boolean)).toHaveLength(1);
      }),
    );
  });

  it("concurrent Alert_Call claims yield exactly one true, per session", async () => {
    await fc.assert(
      fc.asyncProperty(nArb, nArb, async (n, m) => {
        rows.clear();
        seed("a");
        seed("b");
        const results = await Promise.all([
          ...Array.from({ length: n }, () => claimAlertCallSlot("a").then((r) => ["a", r] as const)),
          ...Array.from({ length: m }, () => claimAlertCallSlot("b").then((r) => ["b", r] as const)),
        ]);
        expect(results.filter(([s, r]) => s === "a" && r)).toHaveLength(1);
        expect(results.filter(([s, r]) => s === "b" && r)).toHaveLength(1);
      }),
    );
  });

  it("rollback restores the previous value only when no later claim exists", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.option(fc.integer({ min: 0, max: 1_000 }), { nil: null }),
        fc.boolean(),
        fc.constantFrom("warn", "reply"),
        async (prevOffset, laterClaim, tool) => {
          rows.clear();
          seed("s1");
          const field = tool === "warn" ? "lastWarnAt" : "lastReplyAt";
          const cooldown =
            tool === "warn" ? WHISPER_COOLDOWN_MS.warnSenior : WHISPER_COOLDOWN_MS.replyToSenior;
          const claim = tool === "warn" ? claimWarnSeniorCooldown : claimReplyCooldown;
          const rollback = tool === "warn" ? rollbackWarnSeniorCooldown : rollbackReplyCooldown;

          const previous = prevOffset === null ? null : at(-100_000 + prevOffset);
          rows.get("s1")![field] = previous;

          const mine = at(0);
          expect(await claim("s1", mine)).toBe(true);

          const later = at(cooldown + 1);
          if (laterClaim) expect(await claim("s1", later)).toBe(true);

          const applied = await rollback("s1", mine, previous);
          expect(applied).toBe(!laterClaim);
          const current = rows.get("s1")![field];
          if (laterClaim) expect(current).toEqual(later);
          else expect(current).toEqual(previous);

          // After a successful rollback a legitimate retry is accepted.
          if (!laterClaim) expect(await claim("s1", at(1))).toBe(previous === null || at(1).getTime() - previous.getTime() >= cooldown);
        },
      ),
    );
  });

  it("Alert_Call slot is released on dial failure so a later flag can retry, and release is idempotent", async () => {
    seed("s1");
    expect(await claimAlertCallSlot("s1")).toBe(true);
    expect(await claimAlertCallSlot("s1")).toBe(false);
    expect(await releaseAlertCallSlot("s1")).toBe(true);
    expect(await releaseAlertCallSlot("s1")).toBe(false);
    expect(await claimAlertCallSlot("s1")).toBe(true);
  });

  it("without a release (dial accepted) the Alert_Call slot stays claimed", async () => {
    seed("s1");
    expect(await claimAlertCallSlot("s1")).toBe(true);
    expect(await Promise.all([claimAlertCallSlot("s1"), claimAlertCallSlot("s1")])).toEqual([
      false,
      false,
    ]);
  });
});
