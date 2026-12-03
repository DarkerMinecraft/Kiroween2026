import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PROVISIONING_STATES, ROLES, SENIOR_STATUSES } from "@/lib/constants";
import type { SeniorDetail } from "@/lib/dashboard/caregiver";
import { CHECKLIST_STEP_KEYS } from "@/lib/dashboard/setup-checklist";

// Renders the async server component to static markup in the Node environment
// with the session, loaders and client children mocked. All data is fake.

const getSession = vi.fn();
const resolveRole = vi.fn();
const loadLinkedSeniors = vi.fn();
const loadLinkedSeniorStatuses = vi.fn();
const loadSeniorDetail = vi.fn();
const countAvailableSeats = vi.fn();
const confirmCheckoutSession = vi.fn();

vi.mock("@/components/dashboard/acceptance-banner", () => ({ AcceptanceBanner: () => null }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: (...args: unknown[]) => getSession(...args) } },
}));
vi.mock("@/lib/authz", () => ({
  resolveRole: (...args: unknown[]) => resolveRole(...args),
}));
vi.mock("@/lib/verification-gate", () => ({
  checkVerificationGate: async () => ({ status: "verified" }),
}));
vi.mock("@/lib/dashboard/caregiver", () => ({
  loadLinkedSeniors: (...args: unknown[]) => loadLinkedSeniors(...args),
  loadLinkedSeniorStatuses: (...args: unknown[]) => loadLinkedSeniorStatuses(...args),
  loadSeniorDetail: (...args: unknown[]) => loadSeniorDetail(...args),
  resolveFamilyPlanPriceCents: () => 1499,
}));
vi.mock("@/lib/billing-seats", () => ({
  countAvailableSeats: (...args: unknown[]) => countAvailableSeats(...args),
}));
vi.mock("@/lib/checkout", () => ({
  confirmCheckoutSession: (...args: unknown[]) => confirmCheckoutSession(...args),
}));
vi.mock("@/components/dashboard/known-contacts-manager", () => ({
  KnownContactsManager: () => <div data-testid="known-contacts-manager" />,
}));
vi.mock("@/components/dashboard/blocked-numbers-manager", () => ({
  BlockedNumbersManager: () => <div data-testid="blocked-numbers-manager" />,
}));
vi.mock("@/components/dashboard/local-time", () => ({
  LocalTime: () => <span>local-time</span>,
}));
vi.mock("./_components/add-senior-button", () => ({
  AddSeniorButton: ({ availableSeats, defaultOpen }: { availableSeats: number; defaultOpen?: boolean }) => (
    <button data-testid="add-senior-button" data-seats={availableSeats} data-open={String(!!defaultOpen)} />
  ),
}));
vi.mock("./_components/consent-subscription-controls", () => ({
  ConsentSubscriptionControls: () => <div data-testid="consent-controls" />,
}));
vi.mock("./_components/contact-numbers-manager", () => ({
  ContactNumbersManager: () => <div data-testid="contact-numbers-manager" />,
}));
vi.mock("./_components/personal-number-form", () => ({
  PersonalNumberForm: () => <form data-testid="personal-number-form" />,
}));
vi.mock("./_components/protection-number-controls", () => ({
  ProtectionNumberControls: () => <div data-testid="protection-number-controls" />,
}));
vi.mock("./_components/status-badge", () => ({
  StatusBadge: ({ status }: { status: string }) => <span>{`badge:${status}`}</span>,
}));

import CaregiverDashboardPage from "./page";

const senior = { id: "s1", name: "Fake Senior", contact: "senior@example.test" };

const makeDetail = (overrides: Partial<SeniorDetail> = {}): SeniorDetail => ({
  senior,
  callRecords: [],
  knownContacts: [],
  blockedNumbers: [],
  protectionNumber: {
    provisioningState: PROVISIONING_STATES.active,
    e164Number: "+15550100001",
  },
  subscription: { state: "active", monthlyPriceCents: 2900 },
  maskedPersonalNumber: "***-***-0100",
  personalNumberUsable: true,
  forwardingActive: true,
  unmetConditions: [],
  checklist: [
    { key: CHECKLIST_STEP_KEYS.personalNumber, status: "done" },
    { key: CHECKLIST_STEP_KEYS.protectionNumber, status: "done" },
    { key: CHECKLIST_STEP_KEYS.consent, status: "to_do" },
    { key: CHECKLIST_STEP_KEYS.subscription, status: "done" },
    { key: CHECKLIST_STEP_KEYS.contactNumber, status: "to_do" },
  ],
  status: SENIOR_STATUSES.setupIncomplete,
  maskedEscalationTarget: null,
  caregiverContactNumbers: [],
  familyPlanPriceCents: 2900,
  ...overrides,
});

const render = async (
  opts: {
    seniors?: unknown[];
    detail?: SeniorDetail | null;
    seats?: number;
    query?: Record<string, string>;
  } = {},
): Promise<string> => {
  const { seniors = [], detail = null, seats = 0, query = {} } = opts;
  countAvailableSeats.mockResolvedValue(seats);
  getSession.mockResolvedValue({ user: { id: "user-1" } });
  resolveRole.mockResolvedValue(ROLES.caregiver);
  loadLinkedSeniors.mockResolvedValue(seniors);
  loadLinkedSeniorStatuses.mockResolvedValue({ s1: SENIOR_STATUSES.setupIncomplete });
  loadSeniorDetail.mockResolvedValue(detail);
  const props = {
    searchParams: Promise.resolve(detail ? { senior: "s1", ...query } : query),
  } as unknown as Parameters<typeof CaregiverDashboardPage>[0];
  return renderToStaticMarkup((await CaregiverDashboardPage(props)) as ReactElement);
};

beforeEach(() => {
  getSession.mockReset();
  resolveRole.mockReset();
  loadLinkedSeniors.mockReset();
  loadLinkedSeniorStatuses.mockReset();
  loadSeniorDetail.mockReset();
  countAvailableSeats.mockReset();
  confirmCheckoutSession.mockReset();
});

describe("Caregiver_Dashboard page", () => {
  it("redirects a signed-in non-Caregiver to the resolver", async () => {
    getSession.mockResolvedValue({ user: { id: "user-1" } });
    resolveRole.mockResolvedValue(ROLES.senior);
    const props = { searchParams: Promise.resolve({}) } as unknown as Parameters<
      typeof CaregiverDashboardPage
    >[0];
    await expect(CaregiverDashboardPage(props)).rejects.toThrow("redirect:/post-auth");
    expect(loadLinkedSeniors).not.toHaveBeenCalled();
  });

  it("offers to start a plan when there are no seniors and no paid seat", async () => {
    const html = await render();
    expect(html).toContain("Protect someone you");
    expect(html).toContain('data-seats="0"');
    expect(html).not.toContain("Select a senior");
  });

  it("asks to add the senior once a seat is paid for", async () => {
    const html = await render({ seats: 1 });
    expect(html).toContain("Your plan is");
    expect(html).toContain('data-seats="1"');
  });

  it("confirms the Stripe session and opens the add dialog after payment", async () => {
    confirmCheckoutSession.mockResolvedValue({ ok: true, outcome: "seat_created" });
    const html = await render({ seats: 1, query: { checkout: "paid", session_id: "cs_test_fake" } });
    expect(confirmCheckoutSession).toHaveBeenCalledWith({
      caregiverUserId: "user-1",
      sessionId: "cs_test_fake",
    });
    expect(html).toContain("Payment received.");
    expect(html).toContain('data-open="true"');
  });

  it("warns when the returned payment cannot be confirmed", async () => {
    confirmCheckoutSession.mockResolvedValue({ ok: false, reason: "unpaid" });
    const html = await render({ query: { checkout: "paid", session_id: "cs_test_fake" } });
    expect(html).toContain("We could not confirm that payment");
  });

  it("does not confirm anything when checkout was canceled", async () => {
    const html = await render({ query: { checkout: "canceled" } });
    expect(confirmCheckoutSession).not.toHaveBeenCalled();
    expect(html).toContain("Checkout was canceled");
  });

  it("shows the summary strip once seniors are linked", async () => {
    const html = await render({ seniors: [senior], seats: 2 });
    expect(html).toContain("Seats ready");
    expect(html).toContain('data-seats="2"');
  });
  it("shows the Setup_Checklist with Done and To do for a selected senior", async () => {
    const html = await render({ seniors: [senior], detail: makeDetail() });
    expect(html).toContain("Setup checklist");
    expect(html).toContain("Done");
    expect(html).toContain("To do");
    expect(html).toContain("Record the senior&#x27;s consent");
    expect(html).toContain("Save your own contact number");
    expect(html).toContain("Fake Senior");
  });

  it("warns when the Protection_Number is active but no usable personal number is saved", async () => {
    const html = await render({
      seniors: [senior],
      detail: makeDetail({ personalNumberUsable: false }),
    });
    expect(html).toContain("cannot reach");
    expect(html).toContain("until a personal number is saved.");
    expect(html).toContain("Call screening");
  });

  it("does not warn about a missing personal number when it is usable", async () => {
    const html = await render({ seniors: [senior], detail: makeDetail({ personalNumberUsable: true }) });
    expect(html).not.toContain("until a personal number is saved.");
  });

  it.each([PROVISIONING_STATES.none, PROVISIONING_STATES.provisioning, PROVISIONING_STATES.failed])(
    "does not warn about a missing personal number while the protection number is %s",
    async (provisioningState) => {
      const html = await render({
        seniors: [senior],
        detail: makeDetail({
          personalNumberUsable: false,
          protectionNumber: { provisioningState, e164Number: null },
        }),
      });
      expect(html).not.toContain("until a personal number is saved.");
    },
  );

  it("no longer describes call forwarding as something to turn on", async () => {
    for (const forwardingActive of [true, false]) {
      const html = await render({ seniors: [senior], detail: makeDetail({ forwardingActive }) });
      expect(html.toLowerCase()).not.toContain("turn on call forwarding");
      expect(html).not.toContain("Call forwarding");
      expect(html).toContain("Call screening");
    }
  });

  it("shows the warning banner when the caregiver has no contact numbers", async () => {
    const html = await render({ seniors: [senior], detail: makeDetail() });
    expect(html).toContain('role="alert"');
    expect(html).toContain("You have no contact number saved");
  });

  it("hides the warning banner when the caregiver has contact numbers", async () => {
    const html = await render({
      seniors: [senior],
      detail: makeDetail({
        caregiverContactNumbers: [
          { id: "n1", label: "Mobile", isPrimary: true, maskedNumber: "***-***-0199" },
        ],
      }),
    });
    expect(html).not.toContain("You have no contact number saved");
    expect(html).not.toContain('role="alert"');
  });

  it("redirects to sign-in without a session", async () => {
    getSession.mockResolvedValue(null);
    const props = { searchParams: Promise.resolve({}) } as unknown as Parameters<
      typeof CaregiverDashboardPage
    >[0];
    await expect(CaregiverDashboardPage(props)).rejects.toThrow("redirect:/login?session=expired");
  });
});
