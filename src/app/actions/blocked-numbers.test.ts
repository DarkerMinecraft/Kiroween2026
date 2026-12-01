import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Unit tests for the Blocked_Number Server Actions (task 8.1).
// Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5

const assertCareLink = vi.fn<(caregiverUserId: string, seniorId: string) => Promise<void>>();

class AuthorizationError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = "AuthorizationError";
    this.reason = reason;
  }
}

vi.mock("@/lib/authz", () => ({
  assertCareLink: (...args: [string, string]) => assertCareLink(...args),
  AuthorizationError,
}));

const blockedNumber = {
  findUnique: vi.fn(),
  create: vi.fn(),
  deleteMany: vi.fn(),
};

vi.mock("@/lib/prisma", () => ({
  prisma: { blockedNumber },
}));

class PrismaClientKnownRequestError extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "PrismaClientKnownRequestError";
    this.code = code;
  }
}

vi.mock("@/generated/prisma/client", () => ({
  Prisma: { PrismaClientKnownRequestError },
}));

const { addBlockedNumber, removeBlockedNumber } = await import("./blocked-numbers");

const CAREGIVER_ID = "user-caregiver-1";
const SENIOR_ID = "senior-1";

beforeEach(() => {
  vi.stubEnv("DEFAULT_PHONE_REGION", "US");
  assertCareLink.mockResolvedValue(undefined);
  blockedNumber.findUnique.mockReset();
  blockedNumber.create.mockReset();
  blockedNumber.deleteMany.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("addBlockedNumber", () => {
  it("stores the normalized E.164 number for a linked senior", async () => {
    blockedNumber.findUnique.mockResolvedValue(null);
    blockedNumber.create.mockResolvedValue({ id: "b-1" });

    const result = await addBlockedNumber({
      caregiverUserId: CAREGIVER_ID,
      seniorId: SENIOR_ID,
      number: "(415) 555-0199",
    });

    expect(result).toEqual({ ok: true });
    expect(assertCareLink).toHaveBeenCalledWith(CAREGIVER_ID, SENIOR_ID);
    expect(blockedNumber.create).toHaveBeenCalledWith({
      data: { seniorId: SENIOR_ID, e164Number: "+14155550199" },
    });
  });

  it("rejects an invalid number without any write", async () => {
    const result = await addBlockedNumber({
      caregiverUserId: CAREGIVER_ID,
      seniorId: SENIOR_ID,
      number: "not-a-phone-number",
    });

    expect(result).toMatchObject({ ok: false, field: "number" });
    expect(blockedNumber.findUnique).not.toHaveBeenCalled();
    expect(blockedNumber.create).not.toHaveBeenCalled();
  });

  it("rejects a duplicate (seniorId, e164Number) without creating a record", async () => {
    blockedNumber.findUnique.mockResolvedValue({ id: "b-existing" });

    const result = await addBlockedNumber({
      caregiverUserId: CAREGIVER_ID,
      seniorId: SENIOR_ID,
      number: "+14155550199",
    });

    expect(result).toMatchObject({ ok: false, field: "number" });
    expect(blockedNumber.findUnique).toHaveBeenCalledWith({
      where: { seniorId_e164Number: { seniorId: SENIOR_ID, e164Number: "+14155550199" } },
      select: { id: true },
    });
    expect(blockedNumber.create).not.toHaveBeenCalled();
  });

  it("treats a unique-constraint race on create as a duplicate", async () => {
    blockedNumber.findUnique.mockResolvedValue(null);
    blockedNumber.create.mockRejectedValue(
      new PrismaClientKnownRequestError("unique", "P2002"),
    );

    const result = await addBlockedNumber({
      caregiverUserId: CAREGIVER_ID,
      seniorId: SENIOR_ID,
      number: "+14155550199",
    });

    expect(result).toMatchObject({ ok: false, field: "number" });
  });

  it("returns an authorization failure and writes nothing without a care link", async () => {
    assertCareLink.mockRejectedValue(new AuthorizationError("care_link_absent", "no link"));

    const result = await addBlockedNumber({
      caregiverUserId: CAREGIVER_ID,
      seniorId: SENIOR_ID,
      number: "+14155550199",
    });

    expect(result).toMatchObject({ ok: false, field: "authorization" });
    expect(blockedNumber.findUnique).not.toHaveBeenCalled();
    expect(blockedNumber.create).not.toHaveBeenCalled();
  });
});

describe("removeBlockedNumber", () => {
  it("deletes the record scoped to the senior", async () => {
    blockedNumber.deleteMany.mockResolvedValue({ count: 1 });

    const result = await removeBlockedNumber({
      caregiverUserId: CAREGIVER_ID,
      seniorId: SENIOR_ID,
      blockedNumberId: "b-1",
    });

    expect(result).toEqual({ ok: true });
    expect(blockedNumber.deleteMany).toHaveBeenCalledWith({
      where: { id: "b-1", seniorId: SENIOR_ID },
    });
  });

  it("fails and changes nothing when no record matches", async () => {
    blockedNumber.deleteMany.mockResolvedValue({ count: 0 });

    const result = await removeBlockedNumber({
      caregiverUserId: CAREGIVER_ID,
      seniorId: SENIOR_ID,
      blockedNumberId: "b-other",
    });

    expect(result).toMatchObject({ ok: false, field: "blockedNumberId" });
  });

  it("returns an authorization failure and deletes nothing without a care link", async () => {
    assertCareLink.mockRejectedValue(new AuthorizationError("care_link_absent", "no link"));

    const result = await removeBlockedNumber({
      caregiverUserId: CAREGIVER_ID,
      seniorId: SENIOR_ID,
      blockedNumberId: "b-1",
    });

    expect(result).toMatchObject({ ok: false, field: "authorization" });
    expect(blockedNumber.deleteMany).not.toHaveBeenCalled();
  });
});
