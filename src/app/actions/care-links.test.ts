import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Unit tests for the care-link management flow (task 11.4), focused on the
// 1-50 active-link cap boundary (Req 2.3).
//
// `createSeniorProfile` (the care-links orchestrator) pre-counts the
// Caregiver's active links before creating any account, then re-counts inside a
// `$transaction` before inserting the CareLink. These tests mock `@/lib/auth`
// (auth.api.signUpEmail, used by the delegated account-creation action) and
// `@/lib/prisma` (careLink.count/create/findUnique, caregiverProfile.findUnique,
// seniorProfile.create/findUnique, user.delete, and `$transaction(fn)` invoking
// fn with the mock client).
// Validates: Requirements 2.3

const { authMock, ctxMock, prismaMock } = vi.hoisted(() => {
  // Better Auth internal context used by the no-session Senior account path.
  const ctxMock = {
    password: { hash: vi.fn() },
    internalAdapter: { createUser: vi.fn(), linkAccount: vi.fn() },
  };
  const authMock = {
    api: {
      signUpEmail: vi.fn(),
    },
    $context: Promise.resolve(ctxMock),
  };

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
    caregiverProfile: {
      findUnique: vi.fn(),
    },
    seniorProfile: {
      create: vi.fn(),
      findUnique: vi.fn(),
    },
    careLink: {
      count: vi.fn(),
      create: vi.fn(),
    },
    // The Caregiver has no primary number, so the family-contact sync is a no-op.
    caregiverContactNumber: {
      findFirst: vi.fn(async (): Promise<{ e164Number: string } | null> => null),
    },
    knownContact: {
      findUnique: vi.fn(async () => null),
      findFirst: vi.fn(async () => null),
      upsert: vi.fn(async () => ({})),
    },
    // `$transaction(fn)` runs the callback with the same mock client, so the
    // in-transaction re-count and insert hit the shared `careLink` mocks.
    acceptanceRecord: { create: vi.fn() },
    $transaction: vi.fn(async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock)),
  };

  return { authMock, ctxMock, prismaMock };
});

vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/verification-service", () => ({
  issueEmailVerification: vi.fn(async () => ({ ok: true })),
  createPhoneVerificationForUser: vi.fn(async () => ({ ok: true, pending: true })),
}));

// Imported after the mocks are registered so the module picks up the mocks.
import { createSeniorProfile } from "./care-links";

/** A valid Senior-creation payload reused across the cap tests. */
const input = {
  caregiverUserId: "cg_user_1",
  email: "senior@example.com",
  password: "a-good-password",
  name: "Senior Person",
  personalNumber: "+14155550123",
};

beforeEach(() => {
  // The initiating account is a caregiver, the submitted email is unique, and
  // Better Auth + SeniorProfile creation succeed by default. Each test then
  // overrides `careLink.count` to sit at or below the 50 cap boundary.
  prismaMock.caregiverProfile.findUnique.mockResolvedValue({ id: "cg_1" });
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.user.delete.mockResolvedValue({});
  ctxMock.password.hash.mockResolvedValue("hashed");
  ctxMock.internalAdapter.linkAccount.mockResolvedValue({});
  ctxMock.internalAdapter.createUser.mockResolvedValue({ id: "u_sen" });
  prismaMock.seniorProfile.create.mockResolvedValue({ id: "sen_new" });
  prismaMock.seniorProfile.findUnique.mockResolvedValue({ userId: "u_sen" });
  prismaMock.careLink.create.mockResolvedValue({ id: "link_new" });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("createSeniorProfile - active care-link cap boundary (Req 2.3)", () => {
  it("rejects a new link at the 50-link cap without creating a Senior account or link", async () => {
    // Already at the cap: the pre-count short-circuits before any account or
    // link write, so the Caregiver's existing links are retained unchanged.
    prismaMock.careLink.count.mockResolvedValue(50);

    const result = await createSeniorProfile(input);

    expect(result).toEqual({
      ok: false,
      field: "caregiverUserId",
      message: expect.stringContaining("Maximum"),
    });
    expect(ctxMock.internalAdapter.createUser).not.toHaveBeenCalled();
    expect(prismaMock.seniorProfile.create).not.toHaveBeenCalled();
    expect(prismaMock.careLink.create).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("succeeds at 49 active links, storing the E.164 number and an active care-link in one transaction", async () => {
    prismaMock.careLink.count.mockResolvedValue(49);

    const result = await createSeniorProfile({ ...input, personalNumber: "(415) 555-0123" });

    expect(result).toEqual({ ok: true, seniorId: "sen_new" });
    expect(ctxMock.internalAdapter.createUser).toHaveBeenCalledTimes(1);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.seniorProfile.create).toHaveBeenCalledWith({
      data: { userId: "u_sen", personalNumber: "+14155550123" },
      select: { id: true },
    });
    expect(prismaMock.careLink.create).toHaveBeenCalledWith({
      data: { caregiverId: "cg_1", seniorId: "sen_new", active: true },
    });
    expect(prismaMock.user.delete).not.toHaveBeenCalled();
  });

  it("rolls back the Senior account when the cap is hit during the transaction race", async () => {
    prismaMock.careLink.count
      .mockResolvedValueOnce(49) // pre-check before account creation
      .mockResolvedValueOnce(50); // re-count inside the transaction

    const result = await createSeniorProfile(input);

    expect(result).toEqual({
      ok: false,
      field: "caregiverUserId",
      message: "Maximum linked seniors reached",
    });
    expect(prismaMock.seniorProfile.create).not.toHaveBeenCalled();
    expect(prismaMock.careLink.create).not.toHaveBeenCalled();
    expect(prismaMock.user.delete).toHaveBeenCalledWith({ where: { id: "u_sen" } });
  });
});

describe("createSeniorProfile - field-named errors and atomicity (Req 1.4, 1.5, 1.7)", () => {
  it("rejects an invalid Personal_Number naming the personalNumber field and creates no account", async () => {
    prismaMock.careLink.count.mockResolvedValue(0);

    const result = await createSeniorProfile({ ...input, personalNumber: "abc" });

    expect(result).toMatchObject({ ok: false, field: "personalNumber" });
    expect(ctxMock.internalAdapter.createUser).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("rejects an existing email naming the email field and creates no link", async () => {
    prismaMock.careLink.count.mockResolvedValue(0);
    prismaMock.user.findUnique.mockResolvedValue({ id: "existing" });

    const result = await createSeniorProfile(input);

    expect(result).toMatchObject({ ok: false, field: "email" });
    expect(ctxMock.internalAdapter.createUser).not.toHaveBeenCalled();
    expect(prismaMock.careLink.create).not.toHaveBeenCalled();
  });

  it("removes the account and returns a typed failure when the link write fails", async () => {
    prismaMock.careLink.count.mockResolvedValue(0);
    prismaMock.careLink.create.mockRejectedValue(new Error("db down"));

    const result = await createSeniorProfile(input);

    expect(result.ok).toBe(false);
    expect(prismaMock.user.delete).toHaveBeenCalledWith({ where: { id: "u_sen" } });
  });
});

describe("createSeniorProfile - caregiver becomes a family contact", () => {
  it("adds the caregiver's primary number as a primary family contact in the same transaction", async () => {
    prismaMock.careLink.count.mockResolvedValue(0);
    prismaMock.caregiverContactNumber.findFirst.mockResolvedValueOnce({ e164Number: "+15550001001" });
    prismaMock.caregiverProfile.findUnique.mockResolvedValue({ id: "cg_1", user: { name: "Dana Example" } });

    const result = await createSeniorProfile(input);

    expect(result).toMatchObject({ ok: true });
    expect(prismaMock.knownContact.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          seniorId: "sen_new",
          e164Number: "+15550001001",
          displayName: "Dana",
          isFamily: true,
          isPrimary: true,
        },
      }),
    );
  });
});
