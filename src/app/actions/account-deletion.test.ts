import { beforeEach, describe, expect, it, vi } from "vitest";

// Unit tests for getDeletionPreview and deleteMyAccount.
// Validates: Requirements 7.2, 7.3, 7.8, 7.14, 7.16

const h = vi.hoisted(() => {
  class BillingError extends Error {}
  class TelephonyError extends Error {}
  const db = {
    account: { findFirst: vi.fn() },
    careLink: { findMany: vi.fn(), updateMany: vi.fn() },
    caregiverProfile: { findUnique: vi.fn() },
    partnerProfile: { findUnique: vi.fn() },
    partnerMembership: { findMany: vi.fn(), updateMany: vi.fn() },
    seniorProfile: { findUnique: vi.fn(), findMany: vi.fn() },
    subscription: { updateMany: vi.fn() },
    billingAccount: { findFirst: vi.fn() },
    protectionNumber: { findMany: vi.fn() },
    billingRetentionRecord: { createMany: vi.fn() },
    user: { delete: vi.fn(), deleteMany: vi.fn() },
    $transaction: vi.fn(),
  };
  return {
    BillingError,
    TelephonyError,
    db,
    getSession: vi.fn(),
    signOut: vi.fn(),
    verify: vi.fn(),
    resolveRole: vi.fn(),
    recordAuditEvent: vi.fn(),
    regate: vi.fn(),
    releaseNumber: vi.fn(),
    cancelSubscription: vi.fn(),
    clearRoleHint: vi.fn(),
  };
});

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ delete: vi.fn() }),
}));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: { getSession: h.getSession, signOut: h.signOut },
    $context: Promise.resolve({ password: { verify: h.verify } }),
  },
}));
vi.mock("@/lib/authz", () => ({ resolveRole: h.resolveRole }));
vi.mock("@/lib/audit", () => ({ recordAuditEvent: h.recordAuditEvent }));
vi.mock("@/lib/log-redaction", () => ({ logError: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/lib/screening", () => ({ regateSeniorForwarding: h.regate }));
vi.mock("@/lib/session-role", () => ({ clearRoleHint: h.clearRoleHint }));
vi.mock("@/lib/signalwire", () => ({
  releaseNumber: h.releaseNumber,
  TelephonyError: h.TelephonyError,
}));
vi.mock("@/lib/stripe", () => ({
  cancelSubscription: h.cancelSubscription,
  BillingError: h.BillingError,
}));

const { getDeletionPreview, deleteMyAccount } = await import("./account-deletion");

const USER_ID = "user-1";
const valid = { confirmationPhrase: "DELETE", currentPassword: "pw-fake" };

const linkRow = (opts: {
  id: string;
  name?: string;
  displayName?: string | null;
  createdByMe?: boolean;
  otherCaregiver?: boolean;
}) => ({
  senior: {
    id: opts.id,
    user: {
      name: opts.name ?? `Name ${opts.id}`,
      acceptanceRecords: opts.createdByMe ? [{ id: "a1" }] : [],
    },
    preferences: opts.displayName === undefined ? null : { displayName: opts.displayName },
    careLinks: opts.otherCaregiver ? [{ id: "other" }] : [],
  },
});

const sub = (id: string, state = "active") => ({
  stripeSubscriptionId: id,
  state,
  monthlyPriceCents: 1500,
  createdAt: new Date("2026-01-01T00:00:00Z"),
});

beforeEach(() => {
  vi.clearAllMocks();
  h.getSession.mockResolvedValue({ user: { id: USER_ID } });
  h.resolveRole.mockResolvedValue("caregiver");
  h.verify.mockResolvedValue(true);
  h.db.account.findFirst.mockResolvedValue({ password: "hash" });
  h.db.careLink.findMany.mockResolvedValue([]);
  h.db.billingAccount.findFirst.mockResolvedValue(null);
  h.db.protectionNumber.findMany.mockResolvedValue([]);
  h.db.caregiverProfile.findUnique.mockResolvedValue({ id: "cg-1" });
  h.db.partnerProfile.findUnique.mockResolvedValue({ id: "pt-1" });
  h.db.partnerMembership.findMany.mockResolvedValue([]);
  h.db.seniorProfile.findUnique.mockResolvedValue({ id: "sr-self" });
  h.db.seniorProfile.findMany.mockResolvedValue([]);
  h.db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(h.db));
  h.cancelSubscription.mockResolvedValue(undefined);
  h.releaseNumber.mockResolvedValue(undefined);
  h.signOut.mockResolvedValue(undefined);
});

describe("getDeletionPreview", () => {
  it("returns an empty preview when signed out", async () => {
    h.getSession.mockResolvedValue(null);
    expect(await getDeletionPreview()).toEqual({
      willOrphanSeniors: [],
      soleCaregiverOfOwnSeniors: [],
    });
    expect(h.db.careLink.findMany).not.toHaveBeenCalled();
  });

  it.each(["senior", "partner"])("returns an empty preview for a %s", async (role) => {
    h.resolveRole.mockResolvedValue(role);
    expect(await getDeletionPreview()).toEqual({
      willOrphanSeniors: [],
      soleCaregiverOfOwnSeniors: [],
    });
    expect(h.db.careLink.findMany).not.toHaveBeenCalled();
  });

  it("omits Seniors that have another active Caregiver", async () => {
    h.db.careLink.findMany.mockResolvedValue([
      linkRow({ id: "s1", otherCaregiver: true, createdByMe: true }),
    ]);
    expect(await getDeletionPreview()).toEqual({
      willOrphanSeniors: [],
      soleCaregiverOfOwnSeniors: [],
    });
  });

  it("lists orphaned Seniors by preferred display name, falling back to user name", async () => {
    h.db.careLink.findMany.mockResolvedValue([
      linkRow({ id: "s1", name: "Margaret Smith", displayName: "  Peggy  " }),
      linkRow({ id: "s2", name: "Harold Jones", displayName: "   " }),
      linkRow({ id: "s3", name: "Ada Lovelace" }),
    ]);
    const preview = await getDeletionPreview();
    expect(preview.willOrphanSeniors).toEqual([
      { seniorId: "s1", displayName: "Peggy" },
      { seniorId: "s2", displayName: "Harold Jones" },
      { seniorId: "s3", displayName: "Ada Lovelace" },
    ]);
    expect(preview.soleCaregiverOfOwnSeniors).toEqual([]);
  });

  it("marks only orphaned Seniors the Caregiver created as sole-owned", async () => {
    h.db.careLink.findMany.mockResolvedValue([
      linkRow({ id: "mine", createdByMe: true }),
      linkRow({ id: "theirs" }),
      linkRow({ id: "shared", createdByMe: true, otherCaregiver: true }),
    ]);
    const preview = await getDeletionPreview();
    expect(preview.willOrphanSeniors.map((s) => s.seniorId)).toEqual(["mine", "theirs"]);
    expect(preview.soleCaregiverOfOwnSeniors.map((s) => s.seniorId)).toEqual(["mine"]);
  });

  it("returns an empty preview when the lookup throws", async () => {
    h.db.careLink.findMany.mockRejectedValue(new Error("db down"));
    expect(await getDeletionPreview()).toEqual({
      willOrphanSeniors: [],
      soleCaregiverOfOwnSeniors: [],
    });
  });
});

describe("deleteMyAccount: confirmation and re-authentication", () => {
  it.each(["delete", "DELETE ", "", "Delete"])(
    "rejects the wrong phrase %j and changes nothing",
    async (phrase) => {
      const result = await deleteMyAccount({ ...valid, confirmationPhrase: phrase });
      expect(result).toMatchObject({ ok: false, code: "bad_confirmation" });
      expect(h.verify).not.toHaveBeenCalled();
      expect(h.cancelSubscription).not.toHaveBeenCalled();
      expect(h.db.$transaction).not.toHaveBeenCalled();
    },
  );

  it("rejects a wrong password and changes nothing", async () => {
    h.verify.mockResolvedValue(false);
    const result = await deleteMyAccount(valid);
    expect(result).toMatchObject({ ok: false, code: "bad_auth" });
    expect(h.cancelSubscription).not.toHaveBeenCalled();
    expect(h.releaseNumber).not.toHaveBeenCalled();
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects an empty password without verifying", async () => {
    const result = await deleteMyAccount({ ...valid, currentPassword: "" });
    expect(result).toMatchObject({ ok: false, code: "bad_auth" });
    expect(h.verify).not.toHaveBeenCalled();
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects an account with no credential password", async () => {
    h.db.account.findFirst.mockResolvedValue(null);
    expect(await deleteMyAccount(valid)).toMatchObject({ ok: false, code: "bad_auth" });
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a signed-out caller", async () => {
    h.getSession.mockResolvedValue(null);
    expect(await deleteMyAccount(valid)).toMatchObject({ ok: false, code: "bad_auth" });
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });
});

describe("deleteMyAccount: roles", () => {
  it("deletes a Caregiver: cancels Stripe, deactivates links, re-gates Seniors, audits, deletes user", async () => {
    h.db.billingAccount.findFirst.mockResolvedValue({
      stripeCustomerId: "cus_1",
      subscriptions: [sub("sub_1"), sub("sub_2", "canceled")],
    });
    h.db.careLink.findMany.mockImplementation(async (args: { where: { caregiverId?: string } }) =>
      args.where.caregiverId ? [{ seniorId: "s1" }, { seniorId: "s2" }] : [],
    );

    expect(await deleteMyAccount(valid)).toEqual({ ok: true });

    expect(h.cancelSubscription).toHaveBeenCalledTimes(1);
    expect(h.cancelSubscription).toHaveBeenCalledWith("sub_1");
    expect(h.db.careLink.updateMany).toHaveBeenCalledWith({
      where: { caregiverId: "cg-1" },
      data: { active: false },
    });
    expect(h.regate.mock.calls.map((c) => c[0])).toEqual(["s1", "s2"]);
    expect(h.recordAuditEvent).toHaveBeenCalledWith(USER_ID, "account_deleted", h.db);
    expect(h.db.user.delete).toHaveBeenCalledWith({ where: { id: USER_ID } });
    expect(h.db.user.deleteMany).not.toHaveBeenCalled();
    expect(h.clearRoleHint).toHaveBeenCalled();
    expect(h.signOut).toHaveBeenCalled();
  });

  it("deletes a Partner: cancels Stripe, deactivates memberships, re-gates Seniors", async () => {
    h.resolveRole.mockResolvedValue("partner");
    h.db.billingAccount.findFirst.mockResolvedValue({
      stripeCustomerId: "cus_p",
      subscriptions: [sub("sub_p")],
    });
    h.db.partnerMembership.findMany.mockResolvedValue([{ seniorId: "s9" }]);

    expect(await deleteMyAccount(valid)).toEqual({ ok: true });

    expect(h.db.billingAccount.findFirst.mock.calls[0][0].where).toEqual({
      partner: { userId: USER_ID },
    });
    expect(h.cancelSubscription).toHaveBeenCalledWith("sub_p");
    expect(h.db.partnerMembership.updateMany).toHaveBeenCalledWith({
      where: { partnerId: "pt-1" },
      data: { active: false },
    });
    expect(h.regate).toHaveBeenCalledWith("s9", h.db);
    expect(h.db.billingRetentionRecord.createMany.mock.calls[0][0].data[0].plan).toBe("partner");
    expect(h.db.user.delete).toHaveBeenCalledWith({ where: { id: USER_ID } });
  });

  it("deletes a Senior: releases the number, keeps Caregiver-paid seats, no Stripe call", async () => {
    h.resolveRole.mockResolvedValue("senior");
    h.db.protectionNumber.findMany.mockResolvedValue([{ signalwireId: "sw-1" }]);

    expect(await deleteMyAccount(valid)).toEqual({ ok: true });

    expect(h.releaseNumber).toHaveBeenCalledWith("sw-1");
    expect(h.cancelSubscription).not.toHaveBeenCalled();
    expect(h.db.billingAccount.findFirst).not.toHaveBeenCalled();
    expect(h.db.subscription.updateMany).toHaveBeenCalledWith({
      where: { seniorId: "sr-self", billingAccountId: { not: null } },
      data: { seniorId: null },
    });
    expect(h.db.billingRetentionRecord.createMany).not.toHaveBeenCalled();
    expect(h.db.user.delete).toHaveBeenCalledWith({ where: { id: USER_ID } });
  });

  it("fails with the role missing and changes nothing", async () => {
    h.resolveRole.mockResolvedValue(null);
    expect(await deleteMyAccount(valid)).toMatchObject({ ok: false, code: "failed" });
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });
});

describe("deleteMyAccount: alsoDeleteSeniorIds", () => {
  const setupOwned = () => {
    h.db.careLink.findMany.mockImplementation(async (args: { where: { caregiverId?: string } }) => {
      if (args.where.caregiverId) return [{ seniorId: "mine" }, { seniorId: "theirs" }];
      return [linkRow({ id: "mine", createdByMe: true }), linkRow({ id: "theirs" })];
    });
    h.db.seniorProfile.findMany.mockImplementation(
      async (args: { where: { id: { in: string[] } } }) =>
        args.where.id.in.map((id) => ({ userId: `user-of-${id}` })),
    );
    h.db.protectionNumber.findMany.mockResolvedValue([{ signalwireId: "sw-mine" }]);
  };

  it("deletes a sole-owned Senior, releases its number and does not re-gate it", async () => {
    setupOwned();
    expect(await deleteMyAccount({ ...valid, alsoDeleteSeniorIds: ["mine"] })).toEqual({
      ok: true,
    });
    expect(h.releaseNumber).toHaveBeenCalledWith("sw-mine");
    expect(h.db.user.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["user-of-mine"] } } });
    expect(h.regate.mock.calls.map((c) => c[0])).toEqual(["theirs"]);
  });

  it("ignores ids that are not sole-owned by the Caregiver", async () => {
    setupOwned();
    h.db.protectionNumber.findMany.mockResolvedValue([]);
    expect(
      await deleteMyAccount({ ...valid, alsoDeleteSeniorIds: ["theirs", "unknown"] }),
    ).toEqual({ ok: true });
    expect(h.db.user.deleteMany).not.toHaveBeenCalled();
    expect(h.releaseNumber).not.toHaveBeenCalled();
    expect(h.regate.mock.calls.map((c) => c[0])).toEqual(["mine", "theirs"]);
  });

  it("ignores alsoDeleteSeniorIds for a Partner", async () => {
    h.resolveRole.mockResolvedValue("partner");
    expect(await deleteMyAccount({ ...valid, alsoDeleteSeniorIds: ["mine"] })).toEqual({
      ok: true,
    });
    expect(h.db.user.deleteMany).not.toHaveBeenCalled();
    expect(h.releaseNumber).not.toHaveBeenCalled();
  });
});

describe("deleteMyAccount: external failures", () => {
  it("returns billing_failed and changes nothing locally when Stripe fails", async () => {
    h.db.billingAccount.findFirst.mockResolvedValue({
      stripeCustomerId: "cus_1",
      subscriptions: [sub("sub_1")],
    });
    h.cancelSubscription.mockRejectedValue(new h.BillingError("cancel failed"));
    expect(await deleteMyAccount(valid)).toMatchObject({ ok: false, code: "billing_failed" });
    expect(h.db.$transaction).not.toHaveBeenCalled();
    expect(h.clearRoleHint).not.toHaveBeenCalled();
  });

  it("returns release_failed and changes nothing locally when the number release fails", async () => {
    h.resolveRole.mockResolvedValue("senior");
    h.db.protectionNumber.findMany.mockResolvedValue([{ signalwireId: "sw-1" }]);
    h.releaseNumber.mockRejectedValue(new h.TelephonyError("release failed"));
    expect(await deleteMyAccount(valid)).toMatchObject({ ok: false, code: "release_failed" });
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it("returns a generic failure and keeps the session when the transaction fails", async () => {
    h.db.$transaction.mockRejectedValue(new Error("tx failed"));
    expect(await deleteMyAccount(valid)).toMatchObject({ ok: false, code: "failed" });
    expect(h.clearRoleHint).not.toHaveBeenCalled();
    expect(h.signOut).not.toHaveBeenCalled();
  });

  it("still succeeds when sign-out fails after deletion", async () => {
    h.signOut.mockRejectedValue(new Error("no session"));
    expect(await deleteMyAccount(valid)).toEqual({ ok: true });
  });
});

describe("deleteMyAccount: billing retention rows", () => {
  it("store only Stripe ids, plan, amount and dates, with no name, email or phone", async () => {
    h.db.billingAccount.findFirst.mockResolvedValue({
      stripeCustomerId: "cus_1",
      subscriptions: [sub("sub_1"), sub("sub_2", "canceled")],
    });
    await deleteMyAccount(valid);

    const { data } = h.db.billingRetentionRecord.createMany.mock.calls[0][0];
    expect(data).toHaveLength(2);
    const allowed = [
      "amountCentsSnapshot",
      "plan",
      "stripeCustomerId",
      "stripeSubscriptionId",
      "subscriptionStartedAt",
    ];
    for (const row of data) {
      expect(Object.keys(row).sort()).toEqual(allowed);
      for (const key of Object.keys(row)) {
        expect(key).not.toMatch(/name|email|phone|number/i);
      }
    }
    expect(data[0]).toMatchObject({
      stripeCustomerId: "cus_1",
      stripeSubscriptionId: "sub_1",
      plan: "family",
      amountCentsSnapshot: 1500,
    });
    // Canceled subscriptions are retained but not cancelled again in Stripe.
    expect(h.cancelSubscription).toHaveBeenCalledTimes(1);
  });

  it("writes no retention rows when the account has no subscriptions", async () => {
    await deleteMyAccount(valid);
    expect(h.db.billingRetentionRecord.createMany).not.toHaveBeenCalled();
  });
});

describe("deleteMyAccount: free seats and demo trials", () => {
  it("deletes a Caregiver with a free seat without calling Stripe for it", async () => {
    h.db.billingAccount.findFirst.mockResolvedValue({
      stripeCustomerId: "cus_1",
      subscriptions: [sub("comp_free1"), sub("comp_free2")],
    });

    expect(await deleteMyAccount(valid)).toEqual({ ok: true });
    expect(h.cancelSubscription).not.toHaveBeenCalled();
    expect(h.db.billingRetentionRecord.createMany).not.toHaveBeenCalled();
    expect(h.db.user.delete).toHaveBeenCalledWith({ where: { id: USER_ID } });
  });

  it("cancels and retains only the real Stripe subscription when mixed with free seats and trials", async () => {
    h.db.billingAccount.findFirst.mockResolvedValue({
      stripeCustomerId: "cus_1",
      subscriptions: [sub("comp_free1"), sub("sub_paid"), sub("demo-trial-s1", "trial")],
    });

    expect(await deleteMyAccount(valid)).toEqual({ ok: true });
    expect(h.cancelSubscription).toHaveBeenCalledTimes(1);
    expect(h.cancelSubscription).toHaveBeenCalledWith("sub_paid");
    const { data } = h.db.billingRetentionRecord.createMany.mock.calls[0][0];
    expect(data.map((row: { stripeSubscriptionId: string }) => row.stripeSubscriptionId)).toEqual(["sub_paid"]);
  });
});
