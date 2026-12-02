import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

const RUNS = 100;

interface VerificationRow {
  id: string;
  identifier: string;
  value: string;
  expiresAt: Date;
}

const state = vi.hoisted(() => ({
  verifications: [] as VerificationRow[],
  users: new Map<string, { id: string; emailVerified: boolean; phoneVerified: boolean }>(),
  created: 0,
}));

vi.mock("@/lib/prisma", () => {
  const verification = {
    deleteMany: vi.fn(async ({ where }: { where: { id?: string; identifier?: string } }) => {
      const before = state.verifications.length;
      state.verifications = state.verifications.filter(
        (row) =>
          !(
            (where.id !== undefined && row.id === where.id) ||
            (where.identifier !== undefined && row.identifier === where.identifier)
          ),
      );
      return { count: before - state.verifications.length };
    }),
    create: vi.fn(async ({ data }: { data: VerificationRow }) => {
      state.created += 1;
      state.verifications.push({ ...data });
      return { id: data.id };
    }),
    findMany: vi.fn(async ({ where }: { where: { identifier: string; expiresAt: { gt: Date } } }) =>
      state.verifications.filter(
        (row) => row.identifier === where.identifier && row.expiresAt > where.expiresAt.gt,
      ),
    ),
  };
  const tx = {
    $executeRaw: vi.fn(async () => 0),
    verification,
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const user = state.users.get(where.id);
        return user ? { name: "Test", email: "t@example.test", ...user } : null;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, boolean> }) => {
        Object.assign(state.users.get(where.id) ?? {}, data);
      }),
    },
    verificationSendLog: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async () => ({})),
    },
  };
  return {
    prisma: {
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
      verification,
      user: tx.user,
    },
  };
});

vi.mock("@/lib/verification-rate-limit", () => ({
  checkAndRecordSend: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/lib/authz", () => ({ resolveRole: vi.fn(async () => "caregiver") }));

import { GET } from "./route";
import { hashVerificationToken } from "@/lib/verification-service";

const INVALID = "/verify?email=invalid";
const CONFIRMED = "/verify?email=confirmed";

const callGet = (uid: string, token: string): Promise<Response> =>
  GET(
    new Request(
      `http://localhost/api/verify-email?${new URLSearchParams({ uid, token }).toString()}`,
    ),
  );

const hexToken = fc.stringMatching(/^[0-9a-f]{32}$/);
const userId = fc.stringMatching(/^[a-z0-9]{8,16}$/);

type TokenState = "valid" | "expired" | "used" | "unknown";
const tokenState = fc.constantFrom<TokenState>("valid", "expired", "used", "unknown");
const offsetMs = fc.integer({ min: 60_000, max: 48 * 3_600_000 });

beforeEach(() => {
  state.verifications = [];
  state.users = new Map();
  state.created = 0;
});

describe("verify-email route properties", () => {
  // Feature: registration-phone-email-verification, Property 6: Email token lifecycle
  // **Validates: Requirements 2.5, 2.6**
  it("only a valid unexpired token verifies the email and invalidates the token", async () => {
    await fc.assert(
      fc.asyncProperty(userId, hexToken, hexToken, tokenState, offsetMs, async (uid, token, other, st, offset) => {
        state.verifications = [];
        state.created = 0;
        state.users = new Map([[uid, { id: uid, emailVerified: false, phoneVerified: false }]]);
        // An unrelated live token for another hash, to prove it is not consumed by mistake.
        const decoyHash = hashVerificationToken(other === token ? `${other}x` : other);
        if (st === "valid" || st === "expired") {
          state.verifications.push({
            id: "row-1",
            identifier: uid,
            value: hashVerificationToken(token),
            expiresAt: new Date(Date.now() + (st === "valid" ? offset : -offset)),
          });
        }
        // "used": the row was already deleted, so nothing is stored for it.
        // "unknown": only a different token's row exists.
        if (st === "unknown") {
          state.verifications.push({
            id: "row-2",
            identifier: uid,
            value: decoyHash,
            expiresAt: new Date(Date.now() + offset),
          });
        }
        const rowsBefore = state.verifications.map((r) => ({ ...r }));

        const res = await callGet(uid, token);

        expect(res.status).toBe(303);
        if (st === "valid") {
          expect(res.headers.get("Location")).toBe(CONFIRMED);
          expect(state.users.get(uid)?.emailVerified).toBe(true);
          expect(state.verifications.find((r) => r.id === "row-1")).toBeUndefined();
          // Replaying the same link now cannot succeed again.
          state.users.get(uid)!.emailVerified = false;
          const replay = await callGet(uid, token);
          expect(replay.headers.get("Location")).toBe(INVALID);
          expect(state.users.get(uid)?.emailVerified).toBe(false);
        } else {
          expect(res.headers.get("Location")).toBe(INVALID);
          expect(state.users.get(uid)?.emailVerified).toBe(false);
          expect(state.verifications).toEqual(rowsBefore);
        }
      }),
      { numRuns: RUNS },
    );
  });

  // Feature: registration-phone-email-verification, Property 9: Verified email is never re-verified
  // **Validates: Requirements 2.9**
  it("an already verified email creates no new Verification row", async () => {
    await fc.assert(
      fc.asyncProperty(userId, hexToken, fc.boolean(), async (uid, token, hasRow) => {
        state.verifications = [];
        state.created = 0;
        state.users = new Map([[uid, { id: uid, emailVerified: true, phoneVerified: false }]]);
        if (hasRow)
          state.verifications.push({
            id: "row-1",
            identifier: uid,
            value: hashVerificationToken(token),
            expiresAt: new Date(Date.now() + 3_600_000),
          });
        const rowsBefore = state.verifications.map((r) => ({ ...r }));

        const res = await callGet(uid, token);

        expect(res.headers.get("Location")).toBe(CONFIRMED);
        expect(state.created).toBe(0);
        expect(state.verifications).toEqual(rowsBefore);
        expect(state.users.get(uid)?.emailVerified).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });
});
