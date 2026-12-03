import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// add-senior-redirect-fix, task 3.5: a senior created WITHOUT a session (via
// Better Auth internals) must be a normal credential user: the stored hash is
// verifiable by Better Auth's password.verify, and the user can be found and
// signed in by username or email. Uses a real Better Auth instance on the
// in-memory adapter; only Prisma (profile rows) and next/headers are mocked.
// **Validates: Requirements 3.1, 3.4**

const { holder, prismaMock } = vi.hoisted(() => ({
  holder: {} as { auth?: unknown },
  prismaMock: {
    user: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
    caregiverProfile: { create: vi.fn() },
    seniorProfile: { create: vi.fn() },
    acceptanceRecord: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/auth", () => ({
  get auth() {
    return holder.auth;
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ set: vi.fn(), get: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("@/lib/verification-service", () => ({
  issueEmailVerification: vi.fn(async () => ({ ok: true })),
  createPhoneVerificationForUser: vi.fn(async () => ({ ok: true, pending: true })),
}));

import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { username } from "better-auth/plugins";
import { createSeniorProfile } from "./auth";

const PASSWORD = "a-good-password-1";

beforeEach(() => {
  holder.auth = betterAuth({
    secret: "test-secret-test-secret-test-secret-123",
    baseURL: "http://localhost:3000",
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: { enabled: true },
    plugins: [
      username({
        minUsernameLength: 3,
        maxUsernameLength: 30,
        displayUsername: false,
        usernameValidator: (value) => /^[a-z0-9_.]+$/.test(value),
      }),
    ],
  });
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.user.findFirst.mockResolvedValue(null);
  prismaMock.user.delete.mockResolvedValue({});
  prismaMock.seniorProfile.create.mockResolvedValue({ id: "sen_1" });
  prismaMock.$transaction.mockImplementation(
    async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock),
  );
});

afterEach(() => vi.clearAllMocks());

interface TestAuth {
  $context: Promise<{
    password: { verify: (a: { hash: string; password: string }) => Promise<boolean> };
    internalAdapter: {
      findUserByEmail: (email: string, o?: { includeAccounts: boolean }) => Promise<{
        user: { id: string; username?: string };
        accounts: { providerId: string; password?: string | null }[];
      } | null>;
    };
  }>;
}

describe("senior created without a session can authenticate", () => {
  it("stores a credential hash that password.verify accepts and finds the user by email", async () => {
    const a = holder.auth as unknown as TestAuth;
    const result = await createSeniorProfile({
      name: "Margaret",
      email: "margaret@example.com",
      username: "margaret_h",
      password: PASSWORD,
    });
    expect(result.ok).toBe(true);

    const ctx = await a.$context;
    const found = await ctx.internalAdapter.findUserByEmail("margaret@example.com", {
      includeAccounts: true,
    });
    expect(found?.user.username).toBe("margaret_h");
    const credential = found?.accounts.find((x) => x.providerId === "credential");
    expect(credential?.password).toBeTruthy();
    expect(credential?.password).not.toBe(PASSWORD);
    expect(await ctx.password.verify({ hash: credential!.password!, password: PASSWORD })).toBe(true);
    expect(await ctx.password.verify({ hash: credential!.password!, password: "wrong-password-1" })).toBe(false);
  });

  it("signs in by username and by email with the chosen password", async () => {
    const a = holder.auth as unknown as {
      api: {
        signInUsername: (o: { body: { username: string; password: string } }) => Promise<{ user: { id: string } } | null>;
        signInEmail: (o: { body: { email: string; password: string } }) => Promise<{ user: { id: string } }>;
      };
    };
    const result = await createSeniorProfile({
      name: "Margaret",
      email: "margaret@example.com",
      username: "margaret_h",
      password: PASSWORD,
    });
    expect(result.ok).toBe(true);

    const byUsername = await a.api.signInUsername({
      body: { username: "margaret_h", password: PASSWORD },
    });
    const byEmail = await a.api.signInEmail({
      body: { email: "margaret@example.com", password: PASSWORD },
    });
    expect(byUsername?.user.id).toBeTruthy();
    expect(byEmail.user.id).toBe(byUsername?.user.id);
  });
});
