/**
 * Feature: caregiver-dashboard-management, Property 7: At most one test action
 * succeeds within any 60-second window, per Senior, per action kind
 *
 * **Validates: Requirements 4.6, 7.7**
 */

import fc from "fast-check";
import { afterEach, beforeEach, describe, it, vi } from "vitest";

import { PROVISIONING_STATES } from "@/lib/constants";

const store = vi.hoisted(() => ({
  lastTestCallAt: null as Date | null,
  lastTestAlertAt: null as Date | null,
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/authz", () => ({
  assertCareLink: vi.fn(async () => undefined),
  AuthorizationError: class AuthorizationError extends Error {},
}));
vi.mock("@/lib/escalation", () => ({
  loadEscalationTarget: vi.fn(async () => "+15550000001"),
}));
vi.mock("@/lib/screening", () => ({
  deriveSubscriptionState: vi.fn(() => "active"),
  isForwardingActive: vi.fn(() => true),
}));
vi.mock("@/lib/signalwire", () => ({ dialCall: vi.fn(async () => undefined) }));
vi.mock("@/lib/swml", () => ({
  buildTestCallSwml: vi.fn(() => ({})),
  buildTestAlertSwml: vi.fn(() => ({})),
}));
vi.mock("@/lib/telephony-urls", () => ({ dialStatusUrl: vi.fn(() => "https://example.test/s") }));
vi.mock("@/lib/log-redaction", () => ({ logError: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    seniorProfile: {
      findUnique: vi.fn(async () => ({
        personalNumber: "+15550000002",
        consent: { withdrawn: false },
        subscription: null,
        partnerMembership: null,
        protectionNumber: {
          e164Number: "+15550000003",
          personalNumber: "+15550000002",
          provisioningState: "active",
        },
        lastTestCallAt: store.lastTestCallAt,
        lastTestAlertAt: store.lastTestAlertAt,
      })),
      update: vi.fn(
        async ({ data }: { data: { lastTestCallAt?: Date; lastTestAlertAt?: Date } }) => {
          if (data.lastTestCallAt) store.lastTestCallAt = data.lastTestCallAt;
          if (data.lastTestAlertAt) store.lastTestAlertAt = data.lastTestAlertAt;
        },
      ),
    },
  },
}));

import { sendTestAlert } from "./test-alert";
import { sendTestCall } from "./test-call";

const COOLDOWN_MS = 60_000;
const START = Date.UTC(2030, 0, 1);

type Kind = "call" | "alert";
interface Attempt {
  readonly kind: Kind;
  readonly deltaMs: number;
}

const attemptArb = fc.record({
  kind: fc.constantFrom<Kind>("call", "alert"),
  // Weighted toward the 60s boundary so both outcomes and the edge are exercised.
  deltaMs: fc.oneof(
    fc.integer({ min: 0, max: 130_000 }),
    fc.constantFrom(0, 1, 59_999, 60_000, 60_001),
  ),
});

describe("Property 7: test action cooldown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    store.lastTestCallAt = null;
    store.lastTestAlertAt = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("Feature: caregiver-dashboard-management, Property 7: At most one test action succeeds within any 60-second window, per Senior, per action kind", async () => {
    // Sanity: the mocked state must satisfy the provisioning precondition.
    if (PROVISIONING_STATES.active !== "active") throw new Error("unexpected active state value");

    await fc.assert(
      fc.asyncProperty(fc.array(attemptArb, { minLength: 1, maxLength: 25 }), async (attempts) => {
        store.lastTestCallAt = null;
        store.lastTestAlertAt = null;
        const lastSuccess: Record<Kind, number | null> = { call: null, alert: null };
        let now = START;

        for (const { kind, deltaMs } of attempts as readonly Attempt[]) {
          now += deltaMs;
          vi.setSystemTime(now);

          const prior = lastSuccess[kind];
          const expectedOk = prior === null || now - prior >= COOLDOWN_MS;

          const input = { caregiverUserId: "caregiver-1", seniorId: "senior-1" };
          const result = kind === "call" ? await sendTestCall(input) : await sendTestAlert(input);

          if (result.ok !== expectedOk) {
            throw new Error(
              `kind=${kind} now=${now - START} prior=${prior === null ? "none" : prior - START} expectedOk=${expectedOk} got=${result.ok}`,
            );
          }
          if (!result.ok && result.code !== "cooldown") {
            throw new Error(`unexpected failure code ${result.code}`);
          }
          if (result.ok) lastSuccess[kind] = now;
        }
      }),
      { numRuns: 150 },
    );
  });
});
