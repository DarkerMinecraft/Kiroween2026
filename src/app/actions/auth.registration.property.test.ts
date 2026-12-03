import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

// Property tests for registerAccount (spec: registration-phone-email-verification,
// task 7.2). The real `@/lib/verification-service` runs so the email and Prelude
// properties observe the actual calls; only the IO edges are mocked: Prisma,
// Better Auth, the email sender, the Prelude client and the send rate limit.
// All values are fake.

const { authMock, prismaMock, sendEmailMock, preludeMock, rateLimitMock } = vi.hoisted(() => {
  const authMock = { api: { signUpEmail: vi.fn(), getSession: vi.fn(), signOut: vi.fn() } };
  const prismaMock = {
    user: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
    $transaction: vi.fn(),
    caregiverProfile: { create: vi.fn(), findUnique: vi.fn() },
    seniorProfile: { create: vi.fn(), findUnique: vi.fn() },
    acceptanceRecord: { create: vi.fn() },
    partnerProfile: { create: vi.fn(), findUnique: vi.fn() },
    verification: { deleteMany: vi.fn(), create: vi.fn() },
    phoneVerification: { updateMany: vi.fn(), upsert: vi.fn() },
  };
  return {
    authMock,
    prismaMock,
    sendEmailMock: vi.fn(),
    preludeMock: vi.fn(),
    rateLimitMock: vi.fn(),
  };
});

vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/email", () => ({ sendEmail: sendEmailMock }));
vi.mock("@/lib/prelude", () => ({ createPhoneVerification: preludeMock }));
vi.mock("@/lib/verification-rate-limit", () => ({ checkAndRecordSend: rateLimitMock }));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({ set: vi.fn(), delete: vi.fn() })),
}));

import { registerAccount } from "./auth";
import { normalizeToE164 } from "@/lib/phone";

const isValidPhone = (value: string) => normalizeToE164(value, "US").ok;

// --- Arbitraries -----------------------------------------------------------

/** Valid US numbers in assorted formats; filtered so each really normalizes. */
const validPhoneArb = fc
  .tuple(
    fc.constantFrom("415", "212", "650", "310"),
    fc.constantFrom("555", "234", "867"),
    fc.integer({ min: 0, max: 9999 }).map((n) => String(n).padStart(4, "0")),
    fc.constantFrom("plain", "paren", "dash", "intl"),
  )
  .map(([area, exch, line, style]) => {
    if (style === "paren") return `(${area}) ${exch}-${line}`;
    if (style === "dash") return `${area}-${exch}-${line}`;
    if (style === "intl") return `+1 ${area} ${exch} ${line}`;
    return `${area}${exch}${line}`;
  })
  .filter(isValidPhone);

/** Inputs `normalizeToE164` rejects, including empty and whitespace-only. */
const invalidPhoneArb = fc
  .oneof(
    fc.constantFrom("", " ", "   ", "\t", "\n "),
    fc.string({ maxLength: 20 }),
    fc.stringMatching(/^[0-9]{1,6}$/),
    fc.stringMatching(/^[a-z]{3,10}$/),
    fc.stringMatching(/^\+?[0-9]{16,20}$/),
  )
  .filter((value) => !isValidPhone(value));

const emailArb = fc
  .tuple(fc.stringMatching(/^[a-z0-9]{1,12}$/), fc.constantFrom("example.com", "mail.co"))
  .map(([local, domain]) => `${local}@${domain}`);

const baseInput = (phoneNumber: string, email = "user@example.com") => ({
  email,
  password: "a-good-password",
  name: "Fake Person",
  phoneNumber,
  role: "caregiver",
});

beforeEach(() => {
  vi.stubEnv("APP_BASE_URL", "https://app.example.test");
  vi.stubEnv("PRELUDE_API_KEY", "");
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.user.findFirst.mockResolvedValue(null);
  prismaMock.user.update.mockResolvedValue({});
  prismaMock.user.delete.mockResolvedValue({});
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock) => unknown) =>
    fn(prismaMock),
  );
  prismaMock.caregiverProfile.create.mockResolvedValue({ id: "cg_1" });
  prismaMock.partnerProfile.create.mockResolvedValue({ id: "pt_1" });
  prismaMock.verification.deleteMany.mockResolvedValue({ count: 0 });
  prismaMock.verification.create.mockResolvedValue({ id: "ver_1" });
  prismaMock.phoneVerification.updateMany.mockResolvedValue({ count: 0 });
  prismaMock.phoneVerification.upsert.mockResolvedValue({});
  authMock.api.signUpEmail.mockResolvedValue({ user: { id: "u_1" } });
  rateLimitMock.mockResolvedValue({ allowed: true });
  sendEmailMock.mockResolvedValue({ ok: true });
  preludeMock.mockResolvedValue({ ok: true, verificationId: "vfn_1" });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

// Feature: registration-phone-email-verification, Property 1: Invalid phone input is rejected with no write
// **Validates: Requirements 1.3, 1.4**
describe("Property 1: invalid phone input is rejected with no write", () => {
  it("returns a phoneNumber field error and creates no account or profile", async () => {
    await fc.assert(
      fc.asyncProperty(invalidPhoneArb, async (phone) => {
        vi.clearAllMocks();
        const result = await registerAccount(baseInput(phone));

        const expectedMessage =
          phone.trim() === "" ? "Phone number is required" : "Enter a valid phone number";
        expect(result).toEqual({ ok: false, field: "phoneNumber", message: expectedMessage });
        expect(authMock.api.signUpEmail).not.toHaveBeenCalled();
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
        expect(prismaMock.user.update).not.toHaveBeenCalled();
        expect(prismaMock.caregiverProfile.create).not.toHaveBeenCalled();
        expect(sendEmailMock).not.toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  });
});

// Feature: registration-phone-email-verification, Property 2: Duplicate verified phone number is rejected
// **Validates: Requirements 1.5**
describe("Property 2: duplicate verified phone number is rejected", () => {
  it("rejects a number already verified on another account and creates no user", async () => {
    await fc.assert(
      fc.asyncProperty(validPhoneArb, emailArb, async (phone, email) => {
        vi.clearAllMocks();
        const e164 = (normalizeToE164(phone, "US") as { e164: string }).e164;
        // Model the table: one verified user holds `e164`.
        prismaMock.user.findFirst.mockImplementation(
          async (args: { where: { verificationPhoneNumber: string; phoneVerified: boolean } }) =>
            args.where.verificationPhoneNumber === e164 && args.where.phoneVerified === true
              ? { id: "existing" }
              : null,
        );

        const result = await registerAccount(baseInput(phone, email));

        expect(result).toEqual({
          ok: false,
          field: "phoneNumber",
          message: "This phone number is already registered",
        });
        expect(prismaMock.user.findFirst).toHaveBeenCalledWith({
          where: { verificationPhoneNumber: e164, phoneVerified: true },
          select: { id: true },
        });
        expect(authMock.api.signUpEmail).not.toHaveBeenCalled();
        expect(prismaMock.user.update).not.toHaveBeenCalled();
        expect(prismaMock.caregiverProfile.create).not.toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  });
});

// Feature: registration-phone-email-verification, Property 3: Caregiver registration writes phone number atomically with a verified flag of false
// **Validates: Requirements 1.6, 1.7**
describe("Property 3: caregiver registration writes phone atomically with phoneVerified false", () => {
  it("writes number, false flag and one primary contact number inside one transaction", async () => {
    await fc.assert(
      fc.asyncProperty(validPhoneArb, emailArb, async (phone, email) => {
        vi.clearAllMocks();
        const e164 = (normalizeToE164(phone, "US") as { e164: string }).e164;
        let inTransaction = false;
        const writesInTransaction: string[] = [];
        prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock) => unknown) => {
          inTransaction = true;
          try {
            return await fn(prismaMock);
          } finally {
            inTransaction = false;
          }
        });
        prismaMock.user.update.mockImplementation(async () => {
          if (inTransaction) writesInTransaction.push("user.update");
          return {};
        });
        prismaMock.caregiverProfile.create.mockImplementation(async () => {
          if (inTransaction) writesInTransaction.push("caregiverProfile.create");
          return { id: "cg_1" };
        });

        const result = await registerAccount(baseInput(phone, email));

        expect(result).toEqual({ ok: true });
        expect(prismaMock.user.update).toHaveBeenCalledTimes(1);
        expect(prismaMock.user.update).toHaveBeenCalledWith({
          where: { id: "u_1" },
          data: { verificationPhoneNumber: e164, phoneVerified: false },
        });
        expect(prismaMock.caregiverProfile.create).toHaveBeenCalledTimes(1);
        expect(prismaMock.caregiverProfile.create).toHaveBeenCalledWith({
          data: {
            userId: "u_1",
            contactNumbers: { create: { e164Number: e164, isPrimary: true } },
          },
        });
        // Both writes happened in the same transaction.
        expect(writesInTransaction).toEqual(["user.update", "caregiverProfile.create"]);
      }),
      { numRuns: 100 },
    );
  });

  it("removes the account when the transaction fails, leaving none of the three writes", async () => {
    await fc.assert(
      fc.asyncProperty(validPhoneArb, async (phone) => {
        vi.clearAllMocks();
        prismaMock.$transaction.mockRejectedValue(new Error("interrupted"));

        const result = await registerAccount(baseInput(phone));

        expect(result.ok).toBe(false);
        expect(prismaMock.user.delete).toHaveBeenCalledWith({ where: { id: "u_1" } });
        expect(sendEmailMock).not.toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  });
});

// Feature: registration-phone-email-verification, Property 4: Exactly one verification email is sent on successful registration
// **Validates: Requirements 2.1**
describe("Property 4: exactly one verification email is sent on success", () => {
  it("invokes the email sender once, addressed to the registered email", async () => {
    await fc.assert(
      fc.asyncProperty(validPhoneArb, emailArb, async (phone, email) => {
        vi.clearAllMocks();
        const result = await registerAccount(baseInput(phone, email));

        expect(result).toEqual({ ok: true });
        expect(sendEmailMock).toHaveBeenCalledTimes(1);
        expect(sendEmailMock.mock.calls[0]?.[0]).toMatchObject({ to: email });
      }),
      { numRuns: 100 },
    );
  });
});

// Feature: registration-phone-email-verification, Property 10: Exactly one Prelude verification is created per registration, when configured
// **Validates: Requirements 3.1, 3.3**
describe("Property 10: exactly one Prelude verification per registration when configured", () => {
  it("creates one Prelude verification and stores only its id and status, never the code", async () => {
    await fc.assert(
      fc.asyncProperty(
        validPhoneArb,
        fc.stringMatching(/^[0-9]{4,8}$/),
        fc.stringMatching(/^[a-z0-9]{6,16}$/),
        async (phone, code, preludeId) => {
          vi.clearAllMocks();
          vi.stubEnv("PRELUDE_API_KEY", "fake-key");
          const e164 = (normalizeToE164(phone, "US") as { e164: string }).e164;
          // Even if the client result carried a code, it must not be persisted.
          preludeMock.mockResolvedValue({ ok: true, verificationId: preludeId, code });

          const result = await registerAccount(baseInput(phone));

          expect(result).toEqual({ ok: true });
          expect(preludeMock).toHaveBeenCalledTimes(1);
          expect(preludeMock.mock.calls[0]?.[0]).toBe(e164);
          expect(prismaMock.phoneVerification.upsert).toHaveBeenCalledTimes(1);
          const data = prismaMock.phoneVerification.upsert.mock.calls[0]?.[0].create;
          expect(prismaMock.phoneVerification.upsert.mock.calls[0]?.[0].where).toEqual({
            preludeVerificationId: preludeId,
          });
          expect(data).toEqual({ userId: "u_1", preludeVerificationId: preludeId, status: "pending" });
          expect(Object.keys(data).sort()).toEqual(["preludeVerificationId", "status", "userId"]);
          expect(JSON.stringify(prismaMock.phoneVerification.upsert.mock.calls)).not.toContain(
            `"${code}"`,
          );
        },
      ),
      { numRuns: 100 },
    );
  });

  it("creates no Prelude verification when Prelude is not configured", async () => {
    await fc.assert(
      fc.asyncProperty(validPhoneArb, async (phone) => {
        vi.clearAllMocks();
        const result = await registerAccount(baseInput(phone));

        expect(result).toEqual({ ok: true });
        expect(preludeMock).not.toHaveBeenCalled();
        expect(prismaMock.phoneVerification.upsert).not.toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  });
});
