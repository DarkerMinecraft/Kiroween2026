import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Bug condition exploration (add-senior-redirect-fix, task 1, part a).
// A caregiver adding a senior must NOT create a session or emit a session
// Set-Cookie for the new senior. The `signUpEmail` mock is faithful to Better
// Auth + nextCookies(): it creates a session and writes the session cookie to
// the cookie store. On UNFIXED code these tests FAIL (that confirms the bug).
// Feature: add-senior-redirect-fix, Property 1.
// **Validates: Requirements 2.1, 2.2, 2.4**

const { authMock, ctxMock, prismaMock, cookieStore, sessions } = vi.hoisted(() => {
  const sessions: { userId: string }[] = [];
  const cookieStore = {
    set: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
  };
  // Better Auth internal context: creates the user and credential account only,
  // never a session or cookie.
  const ctxMock = {
    password: { hash: vi.fn(async () => "hashed") },
    internalAdapter: {
      createUser: vi.fn(async (data: { email: string }) => ({ id: `u_${data.email}` })),
      linkAccount: vi.fn(async () => ({})),
    },
  };
  const authMock = {
    $context: Promise.resolve(ctxMock),
    api: {
      signUpEmail: vi.fn(async (args: { body: { email: string } }) => {
        const user = { id: `u_${args.body.email}` };
        sessions.push({ userId: user.id });
        cookieStore.set("better-auth.session_token", `fake.${user.id}`);
        return { user, token: "fake-token" };
      }),
    },
  };
  const prismaMock = {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    caregiverProfile: { create: vi.fn() },
    seniorProfile: { create: vi.fn() },
    acceptanceRecord: { create: vi.fn() },
    session: { create: vi.fn() },
    $transaction: vi.fn(),
  };
  return { authMock, ctxMock, prismaMock, cookieStore, sessions };
});

vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("@/lib/senior-invite", () => ({
  sendSeniorInvite: vi.fn(async () => undefined),
}));
vi.mock("@/lib/verification-service", () => ({
  issueEmailVerification: vi.fn(async () => ({ ok: true })),
  createPhoneVerificationForUser: vi.fn(async () => ({ ok: true, pending: true })),
}));

import { createPhoneVerificationForUser } from "@/lib/verification-service";
import { sendSeniorInvite } from "@/lib/senior-invite";
import { createSeniorProfile } from "./auth";

const validDetails = fc.record({
  name: fc.stringMatching(/^[A-Za-z]{3,20}$/),
  email: fc
    .tuple(fc.stringMatching(/^[a-z]{3,12}$/), fc.stringMatching(/^[a-z]{3,10}$/))
    .map(([local, domain]) => `${local}@${domain}.com`),
});

beforeEach(() => {
  sessions.length = 0;
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.user.findFirst.mockResolvedValue(null);
  prismaMock.user.delete.mockResolvedValue({});
  prismaMock.seniorProfile.create.mockResolvedValue({ id: "sen_1" });
  prismaMock.$transaction.mockImplementation(
    async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock),
  );
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("createSeniorProfile does not hijack the caregiver session", () => {
  it("never calls signUpEmail, creates a session, or sets a session cookie", async () => {
    await fc.assert(
      fc.asyncProperty(validDetails, async (details) => {
        sessions.length = 0;
        authMock.api.signUpEmail.mockClear();
        cookieStore.set.mockClear();
        ctxMock.internalAdapter.createUser.mockClear();
        ctxMock.internalAdapter.linkAccount.mockClear();

        const result = await createSeniorProfile({
          ...details,
          personalNumber: "+14155550123",
        });

        expect(result.ok).toBe(true);
        expect(authMock.api.signUpEmail).not.toHaveBeenCalled();
        expect(ctxMock.internalAdapter.createUser).toHaveBeenCalledTimes(1);
        expect(ctxMock.internalAdapter.linkAccount).toHaveBeenCalledWith(
          expect.objectContaining({ providerId: "credential" }),
        );
        expect(sessions).toHaveLength(0);
        expect(cookieStore.set).not.toHaveBeenCalledWith(
          expect.stringContaining("session_token"),
          expect.anything(),
          expect.anything(),
        );
        expect(
          cookieStore.set.mock.calls.filter(([name]) =>
            String(name).includes("session_token"),
          ),
        ).toHaveLength(0);
      }),
      { numRuns: 25 },
    );
  });
});
describe("Senior setup", () => {
  it("emails a password link and texts a code, without a caregiver-set password", async () => {
    vi.mocked(sendSeniorInvite).mockClear();
    vi.mocked(createPhoneVerificationForUser).mockClear();
    ctxMock.password.hash.mockClear();
    const result = await createSeniorProfile({
      name: "Margaret",
      email: "margaret@example.com",
      personalNumber: "(415) 555-0123",
    });
    expect(result.ok).toBe(true);
    expect(ctxMock.internalAdapter.createUser).toHaveBeenLastCalledWith(
      expect.objectContaining({
        verificationPhoneNumber: "+14155550123",
        phoneVerified: false,
      }),
      expect.anything(),
    );
    // A random placeholder is hashed so the account has no guessable password.
    expect(ctxMock.password.hash).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f]{64}$/));
    expect(sendSeniorInvite).toHaveBeenCalledWith("margaret@example.com");
    expect(createPhoneVerificationForUser).toHaveBeenCalledWith(expect.any(String), "+14155550123");
  });
});
