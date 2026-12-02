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
vi.mock("@/lib/dashboard/caregiver", () => ({
  loadLinkedSeniors: (...args: unknown[]) => loadLinkedSeniors(...args),
  loadLinkedSeniorStatuses: (...args: unknown[]) => loadLinkedSeniorStatuses(...args),
  loadSeniorDetail: (...args: unknown[]) => loadSeniorDetail(...args),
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
vi.mock("./_components/add-senior-form", () => ({
  AddSeniorForm: () => <form data-testid="add-senior-form">Add senior form</form>,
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
  opts: { seniors?: unknown[]; detail?: SeniorDetail | null } = {},
): Promise<string> => {
  const { seniors = [], detail = null } = opts;
  getSession.mockResolvedValue({ user: { id: "user-1" } });
  resolveRole.mockResolvedValue(ROLES.caregiver);
  loadLinkedSeniors.mockResolvedValue(seniors);
  loadLinkedSeniorStatuses.mockResolvedValue({ s1: SENIOR_STATUSES.setupIncomplete });
  loadSeniorDetail.mockResolvedValue(detail);
  const props = {
    searchParams: Promise.resolve(detail ? { senior: "s1" } : {}),
  } as unknown as Parameters<typeof CaregiverDashboardPage>[0];
  return renderToStaticMarkup((await CaregiverDashboardPage(props)) as ReactElement);
};

beforeEach(() => {
  getSession.mockReset();
  resolveRole.mockReset();
  loadLinkedSeniors.mockReset();
  loadLinkedSeniorStatuses.mockReset();
  loadSeniorDetail.mockReset();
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

  it("shows the Add senior form and no old empty-state text when there are no seniors", async () => {
    const html = await render();
    expect(html).toContain('data-testid="add-senior-form"');
    expect(html).not.toContain("Linked seniors");
    expect(html).not.toContain("Select a senior");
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
