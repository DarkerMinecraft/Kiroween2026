import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  users: [] as { id: string; verificationPhoneNumber: string | null }[],
  logs: [] as { userId: string; channel: string; sentAt: Date }[],
}));

vi.mock("@/lib/prisma", () => {
  const tx = {
    $executeRaw: vi.fn(async () => 0),
    verificationSendLog: {
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: {
            channel: string;
            userId?: string;
            sentAt: { gt: Date };
            user?: { verificationPhoneNumber: string };
          };
        }) =>
          state.logs
            .filter((row) => row.channel === where.channel && row.sentAt > where.sentAt.gt)
            .filter((row) => (where.userId === undefined ? true : row.userId === where.userId))
            .filter((row) =>
              where.user === undefined
                ? true
                : state.users.some(
                    (u) =>
                      u.id === row.userId &&
                      u.verificationPhoneNumber === where.user?.verificationPhoneNumber,
                  ),
            )
            .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())
            .map((row) => ({ sentAt: row.sentAt })),
      ),
      create: vi.fn(async ({ data }: { data: { userId: string; channel: string } }) => {
        state.logs.push({ ...data, sentAt: new Date() });
        return data;
      }),
    },
    user: {
      findFirst: vi.fn(async ({ where }: { where: { verificationPhoneNumber: string } }) => {
        const found = state.users.find(
          (u) => u.verificationPhoneNumber === where.verificationPhoneNumber,
        );
        return found ? { id: found.id } : null;
      }),
    },
  };
  return { prisma: { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});

import {
  checkAndRecordSend,
  MAX_SENDS_PER_WINDOW,
  WINDOW_MS,
  type VerificationChannel,
} from "@/lib/verification-rate-limit";

const RUNS = { numRuns: 100 };
const KEY_COUNT = 3;
const START = Date.UTC(2030, 0, 1);

const keysFor = (channel: VerificationChannel, index: number) =>
  channel === "email" ? `user_${index}` : `+1555555000${index}`;

const stepArb = fc.record({
  channel: fc.constantFrom<VerificationChannel>("email", "sms"),
  keyIndex: fc.integer({ min: 0, max: KEY_COUNT - 1 }),
  // Mix of tight bursts and gaps that straddle the 60-minute boundary.
  advanceMs: fc.oneof(
    fc.integer({ min: 0, max: 60_000 }),
    fc.integer({ min: 0, max: WINDOW_MS }),
    fc.integer({ min: WINDOW_MS - 1000, max: WINDOW_MS + 1000 }),
  ),
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("verification rate limiting properties", () => {
  // Feature: registration-phone-email-verification, Property 13: Resend rate limits hold per channel and per key, across any request sequence
  // **Validates: Requirements 3.8, 3.9, 7.2, 10.5**
  it("allows at most 3 provider sends per channel+key per rolling 60 minutes and rejected sends write nothing", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { minLength: 1, maxLength: 40 }), async (steps) => {
        state.users = Array.from({ length: KEY_COUNT }, (_, i) => ({
          id: `user_${i}`,
          verificationPhoneNumber: keysFor("sms", i),
        }));
        state.logs = [];
        vi.setSystemTime(START);

        const providerCalls = new Map<string, number[]>();
        const accepted = new Map<string, number[]>();
        let now = START;

        for (const step of steps) {
          now += step.advanceMs;
          vi.setSystemTime(now);
          const key = keysFor(step.channel, step.keyIndex);
          const id = `${step.channel}:${key}`;
          const history = accepted.get(id) ?? [];
          const expectedAllowed =
            history.filter((t) => t > now - WINDOW_MS).length < MAX_SENDS_PER_WINDOW;
          const rowsBefore = state.logs.length;

          const result = await checkAndRecordSend(step.channel, key);
          // The caller only contacts the provider when the limiter allows.
          if (result.allowed) providerCalls.set(id, [...(providerCalls.get(id) ?? []), now]);

          expect(result.allowed).toBe(expectedAllowed);
          if (result.allowed) {
            accepted.set(id, [...history, now]);
            expect(state.logs.length).toBe(rowsBefore + 1);
          } else {
            expect(state.logs.length).toBe(rowsBefore);
            expect(result.retryAfterSeconds).toBeGreaterThanOrEqual(1);
            expect(result.retryAfterSeconds).toBeLessThanOrEqual(WINDOW_MS / 1000);
          }
        }

        for (const [id, calls] of providerCalls) {
          // Any rolling window ending at a send holds at most 3 sends.
          calls.forEach((t) => {
            const inWindow = calls.filter((c) => c > t - WINDOW_MS && c <= t);
            expect(inWindow.length).toBeLessThanOrEqual(MAX_SENDS_PER_WINDOW);
          });
          expect(accepted.get(id)).toEqual(calls);
        }
      }),
      RUNS,
    );
  });

  // Feature: registration-phone-email-verification, Property 13: Resend rate limits hold per channel and per key, across any request sequence
  // **Validates: Requirements 3.8, 3.9, 7.2, 10.5**
  it("keeps channels and keys independent", async () => {
    state.users = [
      { id: "user_a", verificationPhoneNumber: "+15555550001" },
      { id: "user_b", verificationPhoneNumber: "+15555550002" },
    ];
    state.logs = [];
    vi.setSystemTime(START);

    for (let i = 0; i < MAX_SENDS_PER_WINDOW; i++) {
      expect((await checkAndRecordSend("email", "user_a")).allowed).toBe(true);
    }
    expect((await checkAndRecordSend("email", "user_a")).allowed).toBe(false);
    expect((await checkAndRecordSend("sms", "+15555550001")).allowed).toBe(true);
    expect((await checkAndRecordSend("email", "user_b")).allowed).toBe(true);
  });
});
