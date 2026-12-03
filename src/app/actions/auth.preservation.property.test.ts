import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Preservation properties (add-senior-redirect-fix, task 2). Observed on
// unfixed code: registerAccount signs the new user in via signUpEmail, and
// invalid senior inputs return typed errors with no writes while profile or
// care-link failures delete the orphan user. All values are fake.
// Feature: add-senior-redirect-fix, Property 3.
// **Validates: Requirements 3.1, 3.2, 3.3**

const { authMock, ctxMock, prismaMock } = vi.hoisted(() => ({
  // `ctx` is Better Auth's internal context used by the no-session Senior path.
  ctxMock: {
    password: { hash: vi.fn() },
    internalAdapter: { createUser: vi.fn(), linkAccount: vi.fn() },
  },
  authMock: { api: { signUpEmail: vi.fn() }, $context: null as unknown },
  prismaMock: {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    caregiverProfile: { create: vi.fn() },
    partnerProfile: { create: vi.fn() },
    seniorProfile: { create: vi.fn() },
    acceptanceRecord: { create: vi.fn() },
    careLink: { count: vi.fn(), create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

authMock.$context = Promise.resolve(ctxMock);
authMock.$context = Promise.resolve(ctxMock);
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ set: vi.fn(), delete: vi.fn() }),
}));
vi.mock("@/lib/verification-service", () => ({
  issueEmailVerification: vi.fn(async () => ({ ok: true })),
  createPhoneVerificationForUser: vi.fn(async () => ({ ok: true, pending: true })),
}));

import { createSeniorProfile, registerAccount } from "./auth";

const GENERIC = "Something went wrong. Please try again.";

const validName = fc.stringMatching(/^[A-Za-z]{3,20}$/);
const validPassword = fc.stringMatching(/^[A-Za-z0-9]{8,40}$/);
const validUsername = fc.stringMatching(/^[a-z][a-z0-9_]{3,20}$/);
const validEmail = fc
  .tuple(fc.stringMatching(/^[a-z]{3,12}$/), fc.stringMatching(/^[a-z]{3,10}$/))
  .map(([local, domain]) => `${local}@${domain}.com`);

const expectNoSeniorWrites = () => {
  expect(ctxMock.internalAdapter.createUser).not.toHaveBeenCalled();
  expect(prismaMock.seniorProfile.create).not.toHaveBeenCalled();
  expect(prismaMock.careLink.create).not.toHaveBeenCalled();
  expect(prismaMock.user.delete).not.toHaveBeenCalled();
};

beforeEach(() => {
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.user.findFirst.mockResolvedValue(null);
  prismaMock.user.update.mockResolvedValue({});
  prismaMock.user.delete.mockResolvedValue({});
  prismaMock.caregiverProfile.create.mockResolvedValue({ id: "cg_1" });
  prismaMock.partnerProfile.create.mockResolvedValue({ id: "pt_1" });
  prismaMock.seniorProfile.create.mockResolvedValue({ id: "sen_1" });
  prismaMock.careLink.count.mockResolvedValue(0);
  prismaMock.careLink.create.mockResolvedValue({});
  prismaMock.$transaction.mockImplementation(
    async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock),
  );
  ctxMock.password.hash.mockResolvedValue("hashed");
  ctxMock.internalAdapter.linkAccount.mockResolvedValue({});
  ctxMock.internalAdapter.createUser.mockResolvedValue({ id: "u_new" });
  authMock.api.signUpEmail.mockImplementation(
    async (args: { body: { email: string } }) => ({
      user: { id: `u_${args.body.email}` },
    }),
  );
});

afterEach(() => vi.clearAllMocks());

describe("registerAccount keeps signing the new user in (Req 3.1)", () => {
  it("calls signUpEmail with the normalized credentials and succeeds", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("caregiver", "partner"),
        validName,
        validEmail,
        validPassword,
        async (role, name, email, password) => {
          authMock.api.signUpEmail.mockClear();
          const result = await registerAccount({
            role,
            name,
            email: email.toUpperCase(),
            password,
            phoneNumber: "(415) 555-0123",
          });

          expect(result).toEqual({ ok: true });
          expect(authMock.api.signUpEmail).toHaveBeenCalledTimes(1);
          expect(authMock.api.signUpEmail).toHaveBeenCalledWith({
            body: { name, email: email.toLowerCase(), password },
          });
        },
      ),
      { numRuns: 25 },
    );
  });
});

describe("createSeniorProfile validation errors write nothing (Req 3.3)", () => {
  it("duplicate email returns the typed email error", async () => {
    await fc.assert(
      fc.asyncProperty(validName, validEmail, validPassword, async (name, email, password) => {
        vi.clearAllMocks();
        prismaMock.user.findUnique.mockResolvedValue({ id: "existing" });
        const result = await createSeniorProfile({ name, email, password });
        expect(result).toEqual({
          ok: false,
          field: "email",
          message: "This email is already registered",
        });
        expectNoSeniorWrites();
      }),
      { numRuns: 25 },
    );
  });

  it("taken username returns the typed username error", async () => {
    await fc.assert(
      fc.asyncProperty(validName, validUsername, validPassword, async (name, username, password) => {
        vi.clearAllMocks();
        prismaMock.user.findUnique.mockResolvedValue({ id: "existing" });
        const result = await createSeniorProfile({ name, username, password });
        expect(result).toEqual({
          ok: false,
          field: "username",
          message: "This username is already taken",
        });
        expectNoSeniorWrites();
      }),
      { numRuns: 25 },
    );
  });

  it("weak password returns the typed password error", async () => {
    await fc.assert(
      fc.asyncProperty(
        validName,
        validUsername,
        fc.stringMatching(/^[A-Za-z0-9]{0,7}$/),
        async (name, username, password) => {
          vi.clearAllMocks();
          const result = await createSeniorProfile({ name, username, password });
          expect(result).toEqual({
            ok: false,
            field: "password",
            message: "Password must be at least 8 characters",
          });
          expectNoSeniorWrites();
        },
      ),
      { numRuns: 25 },
    );
  });
});

describe("createSeniorProfile rolls back the orphan user (Req 3.2, 3.3)", () => {
  it("deletes the new user when the care-link cap is reached", async () => {
    await fc.assert(
      fc.asyncProperty(
        validName,
        validUsername,
        validPassword,
        fc.integer({ min: 1, max: 50 }),
        async (name, username, password, max) => {
          vi.clearAllMocks();
          prismaMock.careLink.count.mockResolvedValue(max);
          prismaMock.$transaction.mockImplementation(
            async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock),
          );
          prismaMock.user.findUnique.mockResolvedValue(null);
          prismaMock.user.delete.mockResolvedValue({});
          ctxMock.internalAdapter.createUser.mockResolvedValue({ id: "u_new" });

          const result = await createSeniorProfile({
            name,
            username,
            password,
            careLink: { caregiverId: "cg_1", maxActiveLinks: max },
          });

          expect(result).toEqual({
            ok: false,
            field: "caregiverUserId",
            message: "Maximum linked seniors reached",
          });
          expect(prismaMock.seniorProfile.create).not.toHaveBeenCalled();
          expect(prismaMock.careLink.create).not.toHaveBeenCalled();
          expect(prismaMock.user.delete).toHaveBeenCalledWith({
            where: { id: "u_new" },
          });
        },
      ),
      { numRuns: 25 },
    );
  });

  it("deletes the new user when profile creation fails", async () => {
    await fc.assert(
      fc.asyncProperty(validName, validUsername, validPassword, async (name, username, password) => {
        vi.clearAllMocks();
        prismaMock.user.findUnique.mockResolvedValue(null);
        prismaMock.user.delete.mockResolvedValue({});
        ctxMock.internalAdapter.createUser.mockResolvedValue({ id: "u_new" });
        prismaMock.seniorProfile.create.mockRejectedValue(new Error("db down"));

        const result = await createSeniorProfile({ name, username, password });

        expect(result).toEqual({ ok: false, field: "form", message: GENERIC });
        expect(prismaMock.user.delete).toHaveBeenCalledWith({
          where: { id: "u_new" },
        });
      }),
      { numRuns: 25 },
    );
  });

  it("deletes the new user when the care-link write fails", async () => {
    await fc.assert(
      fc.asyncProperty(validName, validUsername, validPassword, async (name, username, password) => {
        vi.clearAllMocks();
        prismaMock.user.findUnique.mockResolvedValue(null);
        prismaMock.user.delete.mockResolvedValue({});
        prismaMock.careLink.count.mockResolvedValue(0);
        prismaMock.seniorProfile.create.mockResolvedValue({ id: "sen_1" });
        prismaMock.careLink.create.mockRejectedValue(new Error("db down"));
        prismaMock.$transaction.mockImplementation(
          async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock),
        );
        ctxMock.internalAdapter.createUser.mockResolvedValue({ id: "u_new" });

        const result = await createSeniorProfile({
          name,
          username,
          password,
          careLink: { caregiverId: "cg_1", maxActiveLinks: 50 },
        });

        expect(result).toEqual({ ok: false, field: "form", message: GENERIC });
        expect(prismaMock.user.delete).toHaveBeenCalledWith({
          where: { id: "u_new" },
        });
      }),
      { numRuns: 25 },
    );
  });
});
