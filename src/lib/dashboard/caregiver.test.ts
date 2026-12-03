import { beforeEach, describe, expect, it, vi } from "vitest";

// Data-loading tests for the Caregiver_Dashboard loaders (task 15.5). These
// exercise scoping and empty-state behavior: a Caregiver only ever sees Seniors
// they hold an active Care_Link to, an unlinked request is denied by
// `assertCareLink` and reads NO Senior data, and a Caregiver with no profile or
// no active links renders the empty state rather than an error.
// Validates: Requirements 9.2, 9.4

// --- Mock @/lib/authz: assertCareLink resolves (authorized) by default. ----
const assertCareLink = vi.fn<(caregiverUserId: string, seniorId: string) => Promise<void>>();

class AuthorizationError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = "AuthorizationError";
    this.reason = reason;
    Object.setPrototypeOf(this, AuthorizationError.prototype);
  }
}

vi.mock("@/lib/authz", () => ({
  assertCareLink: (...args: [string, string]) => assertCareLink(...args),
  assertPartnerMembership: vi.fn(),
  AuthorizationError,
}));

// --- Mock @/lib/prisma. ----------------------------------------------------
const caregiverProfile = { findUnique: vi.fn() };
const careLink = { findMany: vi.fn() };
const seniorProfile = { findUnique: vi.fn() };

vi.mock("@/lib/prisma", () => ({
  prisma: {
    caregiverProfile,
    careLink,
    seniorProfile,
  },
}));

const loadEscalationTarget = vi.fn<(seniorId: string) => Promise<string | null>>();
vi.mock("@/lib/escalation", () => ({
  loadEscalationTarget: (...args: [string]) => loadEscalationTarget(...args),
}));

// Import after mocks are registered so the loader binds to the mocked modules.
const {
  loadLinkedSeniors,
  loadSeniorDetail,
  resolveFamilyPlanPriceCents,
  resolveProvisioningState,
} = await import("./caregiver");

const CAREGIVER_USER_ID = "user-caregiver-1";
const CAREGIVER_PROFILE_ID = "caregiver-profile-1";
const SENIOR_ID = "senior-1";

beforeEach(() => {
  vi.clearAllMocks();
  assertCareLink.mockResolvedValue(undefined);
  loadEscalationTarget.mockResolvedValue(null);
  vi.unstubAllEnvs();
});

describe("loadLinkedSeniors", () => {
  it("returns the Seniors the Caregiver holds an active Care_Link to (Req 9.1)", async () => {
    caregiverProfile.findUnique.mockResolvedValue({ id: CAREGIVER_PROFILE_ID });
    careLink.findMany.mockResolvedValue([
      {
        senior: {
          id: SENIOR_ID,
          user: { name: "Mabel", email: "mabel@example.com" },
        },
      },
      {
        senior: {
          id: "senior-2",
          user: { name: null, email: "ezra@example.com" },
        },
      },
    ]);

    const result = await loadLinkedSeniors(CAREGIVER_USER_ID);

    expect(result).toEqual([
      { id: SENIOR_ID, name: "Mabel", contact: "mabel@example.com" },
      { id: "senior-2", name: null, contact: "ezra@example.com" },
    ]);
    // Links are scoped to this Caregiver's profile and the active flag.
    expect(careLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { caregiverId: CAREGIVER_PROFILE_ID, active: true },
      }),
    );
  });

  it("shows the username, never the placeholder email, for a username-only Senior", async () => {
    caregiverProfile.findUnique.mockResolvedValue({ id: CAREGIVER_PROFILE_ID });
    careLink.findMany.mockResolvedValue([
      {
        senior: {
          id: SENIOR_ID,
          user: {
            name: "Margaret",
            email: "margaret_h@senior.mabel.invalid",
            username: "margaret_h",
          },
        },
      },
    ]);
    const result = await loadLinkedSeniors(CAREGIVER_USER_ID);
    expect(result).toEqual([
      { id: SENIOR_ID, name: "Margaret", contact: "margaret_h" },
    ]);
  });

  it("returns an empty array when the account has no CaregiverProfile (empty state, Req 9.2)", async () => {
    caregiverProfile.findUnique.mockResolvedValue(null);

    const result = await loadLinkedSeniors(CAREGIVER_USER_ID);

    expect(result).toEqual([]);
    // No profile means no links are even queried.
    expect(careLink.findMany).not.toHaveBeenCalled();
  });

  it("returns an empty array when the Caregiver has no active links (empty state, Req 9.2)", async () => {
    caregiverProfile.findUnique.mockResolvedValue({ id: CAREGIVER_PROFILE_ID });
    careLink.findMany.mockResolvedValue([]);

    const result = await loadLinkedSeniors(CAREGIVER_USER_ID);

    expect(result).toEqual([]);
  });
});

describe("resolveFamilyPlanPriceCents", () => {
  it.each([
    [undefined, 1499],
    ["", 1499],
    ["abc", 1499],
    ["0", 1499],
    ["-5", 1499],
    ["14.99", 1499],
    ["1999", 1999],
  ])("maps %s to %i", (raw, expected) => {
    if (raw === undefined) vi.stubEnv("STRIPE_FAMILY_PRICE_CENTS", "");
    else vi.stubEnv("STRIPE_FAMILY_PRICE_CENTS", raw);
    expect(resolveFamilyPlanPriceCents()).toBe(expected);
  });
});

describe("loadSeniorDetail", () => {
  it("derives masked numbers, gate state, checklist, status, contacts and price (Req 2.6, 4.1, 4.2, 5.1, 5.8, 7.8, 8.1, 8.2)", async () => {
    vi.stubEnv("STRIPE_FAMILY_PRICE_CENTS", "1799");
    caregiverProfile.findUnique.mockResolvedValue({
      contactNumbers: [
        { id: "cn-1", e164Number: "+15555550111", label: "Mobile", isPrimary: true },
        { id: "cn-2", e164Number: "+15555550122", label: null, isPrimary: false },
      ],
    });
    loadEscalationTarget.mockResolvedValue("+15555550111");
    seniorProfile.findUnique.mockResolvedValue({
      id: SENIOR_ID,
      user: { name: "Mabel", email: "mabel@example.com" },
      personalNumber: "+15555550100",
      protectionNumber: {
        provisioningState: "active",
        e164Number: "+15555550123",
        personalNumber: "+15555550100",
      },
      subscription: { state: "active", monthlyPriceCents: 1799 },
      consent: { withdrawn: false },
      partnerMembership: null,
      knownContacts: [],
      blockedNumbers: [],
      callRecords: [],
    });

    const detail = await loadSeniorDetail(CAREGIVER_USER_ID, SENIOR_ID);

    expect(detail.maskedPersonalNumber).toBe("••••0100");
    // The fictional 555-01xx fixture is not a valid E.164 number.
    expect(detail.personalNumberUsable).toBe(false);
    expect(detail.protectionNumber.e164Number).toBe("+15555550123");
    expect(detail.forwardingActive).toBe(true);
    expect(detail.unmetConditions).toEqual([]);
    expect(detail.status).toBe("protected");
    expect(detail.checklist.every((step) => step.status === "done")).toBe(true);
    expect(detail.maskedEscalationTarget).toBe("••••0111");
    expect(detail.caregiverContactNumbers).toEqual([
      { id: "cn-1", label: "Mobile", isPrimary: true, maskedNumber: "••••0111" },
      { id: "cn-2", label: null, isPrimary: false, maskedNumber: "••••0122" },
    ]);
    expect(detail.familyPlanPriceCents).toBe(1799);
    // No raw full number leaks anywhere except the protection number display.
    const serialized = JSON.stringify({
      ...detail,
      protectionNumber: undefined,
      callRecords: undefined,
    });
    expect(serialized).not.toContain("+1555555");
  });

  it("marks a valid E.164 Personal_Number usable without exposing it (Req 4.3, 8.3)", async () => {
    caregiverProfile.findUnique.mockResolvedValue({ contactNumbers: [] });
    seniorProfile.findUnique.mockResolvedValue({
      id: SENIOR_ID,
      user: { name: "Mabel", email: "mabel@example.com" },
      personalNumber: "+14155552671",
      protectionNumber: null,
      subscription: null,
      consent: null,
      partnerMembership: null,
      knownContacts: [],
      blockedNumbers: [],
      callRecords: [],
    });

    const detail = await loadSeniorDetail(CAREGIVER_USER_ID, SENIOR_ID);

    expect(detail.personalNumberUsable).toBe(true);
    expect(JSON.stringify(detail)).not.toContain("4155552671");
  });

  it("reports setup-incomplete state with unmet conditions and no targets for a bare Senior", async () => {
    caregiverProfile.findUnique.mockResolvedValue({ contactNumbers: [] });
    seniorProfile.findUnique.mockResolvedValue({
      id: SENIOR_ID,
      user: { name: null, email: "mabel@example.com" },
      personalNumber: null,
      protectionNumber: null,
      subscription: null,
      consent: null,
      partnerMembership: null,
      knownContacts: [],
      blockedNumbers: [],
      callRecords: [],
    });

    const detail = await loadSeniorDetail(CAREGIVER_USER_ID, SENIOR_ID);

    expect(detail.maskedPersonalNumber).toBeNull();
    expect(detail.personalNumberUsable).toBe(false);
    expect(detail.maskedEscalationTarget).toBeNull();
    expect(detail.forwardingActive).toBe(false);
    expect(detail.unmetConditions).toEqual(["consent", "subscription"]);
    expect(detail.status).toBe("setup_incomplete");
    expect(detail.checklist.every((step) => step.status === "to_do")).toBe(true);
    expect(detail.caregiverContactNumbers).toEqual([]);
    expect(detail.familyPlanPriceCents).toBe(1499);
  });

  it("returns the selected Senior's detail when the Care_Link assertion resolves (Req 9.3)", async () => {
    caregiverProfile.findUnique.mockResolvedValue({ contactNumbers: [] });
    seniorProfile.findUnique.mockResolvedValue({
      id: SENIOR_ID,
      user: { name: "Mabel", email: "mabel@example.com" },
      protectionNumber: { provisioningState: "active", e164Number: "+15555550123" },
      subscription: { state: "active", monthlyPriceCents: 999 },
      knownContacts: [],
      blockedNumbers: [],
      callRecords: [],
    });

    const detail = await loadSeniorDetail(CAREGIVER_USER_ID, SENIOR_ID);

    // Authorization was checked for exactly this caregiver/senior pair first.
    expect(assertCareLink).toHaveBeenCalledWith(CAREGIVER_USER_ID, SENIOR_ID);
    expect(detail.senior).toEqual({
      id: SENIOR_ID,
      name: "Mabel",
      contact: "mabel@example.com",
    });
    // The Senior read is scoped to the requested id only.
    expect(seniorProfile.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: SENIOR_ID } }),
    );
  });

  it("maps summaries, Flagged_Events, session outcome, flags and blocked numbers (Req 14.3, 14.6, 12.1, 12.3, 2.1)", async () => {
    const occurredAt = new Date("2026-01-01T10:00:00Z");
    caregiverProfile.findUnique.mockResolvedValue({ contactNumbers: [] });
    seniorProfile.findUnique.mockResolvedValue({
      id: SENIOR_ID,
      user: { name: "Mabel", email: "mabel@example.com" },
      protectionNumber: null,
      subscription: null,
      knownContacts: [
        { id: "kc-1", e164Number: "+15555550101", displayName: "Maria", isFamily: true, isPrimary: true },
      ],
      blockedNumbers: [{ id: "bn-1", e164Number: "+15555550199" }],
      callRecords: [
        {
          id: "call-1",
          callerNumber: "+15555550142",
          knownContactName: null,
          startedAt: occurredAt,
          endedAt: null,
          screeningOutcome: "message",
          riskCategory: "Fraud",
          riskScore: 90,
          disposition: "not_forwarded",
          report: {
            statedPurpose: "gift cards",
            riskCategory: "Fraud",
            reasonText: "Caller: Sam\nMessage: call me\nOutcome: message",
            available: true,
          },
          callSession: {
            outcome: "caller_hung_up",
            flaggedEvents: [
              { id: "fe-1", occurredAt, redFlagSentence: "Buy gift cards now", riskScore: 85 },
            ],
          },
        },
        {
          id: "call-2",
          callerNumber: "+15555550143",
          knownContactName: null,
          startedAt: occurredAt,
          endedAt: null,
          screeningOutcome: "screening",
          riskCategory: null,
          riskScore: null,
          disposition: "unscreened",
          report: null,
          callSession: null,
        },
      ],
    });

    const detail = await loadSeniorDetail(CAREGIVER_USER_ID, SENIOR_ID);

    expect(detail.knownContacts[0]).toMatchObject({ isFamily: true, isPrimary: true });
    expect(detail.blockedNumbers).toEqual([{ id: "bn-1", e164Number: "+15555550199" }]);
    expect(detail.callRecords[0].report?.reasonText).toContain("Message: call me");
    expect(detail.callRecords[0].sessionOutcome).toBe("caller_hung_up");
    expect(detail.callRecords[0].flaggedEvents).toEqual([
      { id: "fe-1", occurredAt, redFlagSentence: "Buy gift cards now", riskScore: 85 },
    ]);
    expect(detail.callRecords[0].riskScore).toBe(90);
    expect(detail.callRecords[0].screeningOutcome).toBe("message");
    expect(detail.callRecords[1].sessionOutcome).toBeNull();
    expect(detail.callRecords[1].flaggedEvents).toEqual([]);
  });

  it("rejects with AuthorizationError and reads NO Senior data when unlinked (Req 9.4)", async () => {
    assertCareLink.mockRejectedValue(
      new AuthorizationError("care_link_absent", "No active care-link"),
    );

    await expect(loadSeniorDetail(CAREGIVER_USER_ID, SENIOR_ID)).rejects.toBeInstanceOf(
      AuthorizationError,
    );

    // The denial happens before any Senior data is read — no leak of another
    // user's data (Req 9.4).
    expect(seniorProfile.findUnique).not.toHaveBeenCalled();
  });
});

describe("resolveProvisioningState (Req 3.5, 4.7)", () => {
  const now = new Date("2026-01-01T12:00:00Z");
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const MIN = 60_000;

  it("maps a stale provisioning row to failed", () => {
    expect(
      resolveProvisioningState({ provisioningState: "provisioning", updatedAt: ago(6 * MIN) }, now),
    ).toBe("failed");
  });

  it("keeps a fresh or exactly-5-minute provisioning row as provisioning", () => {
    expect(
      resolveProvisioningState({ provisioningState: "provisioning", updatedAt: ago(MIN) }, now),
    ).toBe("provisioning");
    expect(
      resolveProvisioningState({ provisioningState: "provisioning", updatedAt: ago(5 * MIN) }, now),
    ).toBe("provisioning");
  });

  it("never alters active or failed rows, however old", () => {
    expect(
      resolveProvisioningState({ provisioningState: "active", updatedAt: ago(60 * MIN) }, now),
    ).toBe("active");
    expect(
      resolveProvisioningState({ provisioningState: "failed", updatedAt: ago(60 * MIN) }, now),
    ).toBe("failed");
  });

  it("returns none when there is no row", () => {
    expect(resolveProvisioningState(null, now)).toBe("none");
  });

  it("loadSeniorDetail presents a stale provisioning row as failed without writing", async () => {
    caregiverProfile.findUnique.mockResolvedValue({ contactNumbers: [] });
    seniorProfile.findUnique.mockResolvedValue({
      id: SENIOR_ID,
      user: { name: "Mabel", email: "mabel@example.com" },
      personalNumber: null,
      protectionNumber: {
        provisioningState: "provisioning",
        e164Number: null,
        personalNumber: "",
        updatedAt: new Date(Date.now() - 10 * MIN),
      },
      subscription: null,
      consent: null,
      partnerMembership: null,
      knownContacts: [],
      blockedNumbers: [],
      callRecords: [],
    });

    const detail = await loadSeniorDetail(CAREGIVER_USER_ID, SENIOR_ID);

    expect(detail.protectionNumber.provisioningState).toBe("failed");
    expect(assertCareLink).toHaveBeenCalledWith(CAREGIVER_USER_ID, SENIOR_ID);
  });
});
