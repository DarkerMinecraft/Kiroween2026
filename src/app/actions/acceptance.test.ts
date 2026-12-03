import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock, prismaMock, txMock, auditMock } = vi.hoisted(() => {
  const txMock = {
    acceptanceRecord: { findUnique: vi.fn(), upsert: vi.fn() },
  };
  return {
    authMock: { api: { getSession: vi.fn() } },
    txMock,
    prismaMock: {
      acceptanceRecord: { findFirst: vi.fn() },
      $transaction: vi.fn(),
    },
    auditMock: vi.fn(),
  };
});

vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/audit", () => ({ recordAuditEvent: auditMock }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { GENERIC_FAILURE_MESSAGE } from "@/lib/action-messages";
import { LEGAL_LAST_UPDATED } from "@/lib/legal";
import { ACCEPTANCE_DOCUMENT_SET } from "@/lib/legal-version";
import { acceptCurrentLegalVersion, getMyAcceptanceStatus } from "./acceptance";

const signIn = () => authMock.api.getSession.mockResolvedValue({ user: { id: "u_1" } });

beforeEach(() => {
  vi.clearAllMocks();
  signIn();
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof txMock) => unknown) =>
    fn(txMock),
  );
  txMock.acceptanceRecord.findUnique.mockResolvedValue(null);
  txMock.acceptanceRecord.upsert.mockResolvedValue({});
});

describe("getMyAcceptanceStatus", () => {
  it("returns null when signed out", async () => {
    authMock.api.getSession.mockResolvedValue(null);
    expect(await getMyAcceptanceStatus()).toBeNull();
    expect(prismaMock.acceptanceRecord.findFirst).not.toHaveBeenCalled();
  });

  it("reports not current when no record exists", async () => {
    prismaMock.acceptanceRecord.findFirst.mockResolvedValue(null);
    expect(await getMyAcceptanceStatus()).toEqual({
      legalVersion: null,
      acceptedAt: null,
      isCurrent: false,
      acceptedOnUsersBehalf: false,
    });
  });

  it("reports current when the latest record matches the live version", async () => {
    const acceptedAt = new Date("2026-12-03T10:00:00Z");
    prismaMock.acceptanceRecord.findFirst.mockResolvedValue({
      legalVersion: LEGAL_LAST_UPDATED,
      acceptedAt,
      acceptedOnBehalfByUserId: null,
    });
    expect(await getMyAcceptanceStatus()).toEqual({
      legalVersion: LEGAL_LAST_UPDATED,
      acceptedAt,
      isCurrent: true,
      acceptedOnUsersBehalf: false,
    });
    expect(prismaMock.acceptanceRecord.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "u_1" }, orderBy: { acceptedAt: "desc" } }),
    );
  });

  it("reports stale when the latest record is an older version", async () => {
    prismaMock.acceptanceRecord.findFirst.mockResolvedValue({
      legalVersion: "2020-01-01",
      acceptedAt: new Date("2020-01-02T00:00:00Z"),
      acceptedOnBehalfByUserId: null,
    });
    const status = await getMyAcceptanceStatus();
    expect(status?.isCurrent).toBe(false);
    expect(status?.legalVersion).toBe("2020-01-01");
  });

  it("flags acceptance made on the user's behalf by a caregiver", async () => {
    prismaMock.acceptanceRecord.findFirst.mockResolvedValue({
      legalVersion: LEGAL_LAST_UPDATED,
      acceptedAt: new Date(),
      acceptedOnBehalfByUserId: "caregiver_1",
    });
    const status = await getMyAcceptanceStatus();
    expect(status?.acceptedOnUsersBehalf).toBe(true);
    expect(status?.isCurrent).toBe(true);
  });
});

describe("acceptCurrentLegalVersion", () => {
  it("asks the user to sign in when there is no session", async () => {
    authMock.api.getSession.mockResolvedValue(null);
    const result = await acceptCurrentLegalVersion();
    expect(result).toMatchObject({ ok: false, field: "form" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("creates a record for the live version and audits it", async () => {
    expect(await acceptCurrentLegalVersion()).toEqual({ ok: true });
    expect(txMock.acceptanceRecord.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          userId: "u_1",
          legalVersion: LEGAL_LAST_UPDATED,
          documentSet: ACCEPTANCE_DOCUMENT_SET,
        }),
        update: {},
      }),
    );
    expect(auditMock).toHaveBeenCalledWith("u_1", "acceptance_recorded", txMock);
  });

  it("is a no-op when the version is already accepted", async () => {
    txMock.acceptanceRecord.findUnique.mockResolvedValue({ id: "a_1" });
    expect(await acceptCurrentLegalVersion()).toEqual({ ok: true });
    expect(txMock.acceptanceRecord.upsert).not.toHaveBeenCalled();
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("returns the generic failure message when the write fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    txMock.acceptanceRecord.upsert.mockRejectedValue(new Error("db down"));
    expect(await acceptCurrentLegalVersion()).toEqual({
      ok: false,
      field: "form",
      message: GENERIC_FAILURE_MESSAGE,
    });
  });
});
