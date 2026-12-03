import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONTRAST_MODES, FORWARDING_STATES, ROLES, TEXT_SIZES } from "@/lib/constants";
import type { SeniorHomeData } from "@/lib/dashboard/senior-home";

// Renders the async server component to static markup in the Node environment
// with the session, loader and client children mocked. All data is fake.

const getSession = vi.fn();
const loadSeniorHome = vi.fn();
const resolveRole = vi.fn();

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
vi.mock("@/lib/dashboard/senior-home", () => ({
  loadSeniorHome: (...args: unknown[]) => loadSeniorHome(...args),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: async () => ({
        email: "fake@example.com",
        verificationPhoneNumber: "+15550100004",
        phoneVerified: true,
      }),
    },
  },
}));
vi.mock("./account-card", () => ({
  AccountCard: () => <div data-testid="account-card" />,
}));
vi.mock("./blocked-numbers-card", () => ({
  BlockedNumbersCard: () => <div data-testid="blocked-numbers-card" />,
}));
vi.mock("./call-caregiver-button", () => ({
  CallCaregiverButton: () => <button type="button">Call my caregiver</button>,
}));
vi.mock("./preferences-form", () => ({
  PreferencesForm: () => <form data-testid="preferences-form" />,
}));

import SeniorDashboardPage from "./page";

const baseData = (overrides: Partial<SeniorHomeData["preferences"]> = {}): SeniorHomeData => ({
  protection: {
    forwardingStatus: FORWARDING_STATES.active,
    protectionNumber: "+15550100001",
    escalationTarget: { name: "Pat Example", maskedNumber: "***-***-0199" },
  },
  today: { received: 5, screened: 3, blocked: 1, flagged: 1 },
  calls: [
    {
      id: "c1",
      callerName: null,
      callerNumber: "+15550100002",
      timestamp: new Date("2026-01-02T10:00:00Z"),
      outcomeLabel: "Call was blocked",
      isFlagged: true,
    },
  ],
  knownContacts: [{ id: "k1", e164Number: "+15550100003", displayName: "Fake Friend" }],
  blockedNumbers: [],
  preferences: {
    textSize: TEXT_SIZES.large,
    contrastMode: CONTRAST_MODES.standard,
    displayName: null,
    showKnownContacts: true,
    showRecentCalls: true,
    ...overrides,
  },
});

const render = async (data: SeniorHomeData): Promise<string> => {
  getSession.mockResolvedValue({ user: { id: "user-1" } });
  resolveRole.mockResolvedValue(ROLES.senior);
  loadSeniorHome.mockResolvedValue(data);
  return renderToStaticMarkup((await SeniorDashboardPage()) as ReactElement);
};

beforeEach(() => {
  getSession.mockReset();
  loadSeniorHome.mockReset();
  resolveRole.mockReset();
});

describe("Senior_Dashboard page", () => {
  it("renders defaults: large text, standard contrast, all sections", async () => {
    const html = await render(baseData());
    expect(html).toContain("text-xl");
    expect(html).not.toContain("--background:#ffffff");
    expect(html).toContain(">Hello<");
    expect(html).toContain("Your protection");
    expect(html).toContain("Today");
    expect(html).toContain("Recent calls");
    expect(html).toContain("Scam warning");
    expect(html).toContain("Known contacts");
    expect(html).toContain("Fake Friend");
    expect(html).toContain("Blocked numbers");
    expect(html).toContain("My settings");
  });

  it("describes call screening and shows the full number to give to others", async () => {
    const html = await render(baseData());
    expect(html).toContain("Call screening");
    expect(html).not.toContain("Call forwarding");
    expect(html.toLowerCase()).not.toContain("turn on call forwarding");
    expect(html).toContain("Give this number to others");
    expect(html).toContain("+15550100001");
  });

  it("applies the display name, text size and contrast preferences", async () => {
    const html = await render(
      baseData({
        displayName: "Margaret",
        textSize: TEXT_SIZES.extraLarge,
        contrastMode: CONTRAST_MODES.high,
      }),
    );
    expect(html).toContain("Hello, Margaret");
    expect(html).toContain("text-2xl");
    expect(html).toContain("[--background:#ffffff]");
    expect(html).toContain("ring-black");
  });

  it("applies the normal text size", async () => {
    const html = await render(baseData({ textSize: TEXT_SIZES.normal }));
    expect(html).toContain("min-h-screen bg-background text-foreground text-base");
  });

  it("hides the Recent calls and Known contacts sections when turned off", async () => {
    const html = await render(
      baseData({ showRecentCalls: false, showKnownContacts: false }),
    );
    expect(html).not.toContain("Recent calls");
    expect(html).not.toContain("Known contacts");
    expect(html).not.toContain("Fake Friend");
    expect(html).toContain("Your protection");
    expect(html).toContain("Today");
    expect(html).toContain("My settings");
  });

  it("redirects to sign-in without a session", async () => {
    getSession.mockResolvedValue(null);
    await expect(SeniorDashboardPage()).rejects.toThrow("redirect:/login?session=expired");
    expect(loadSeniorHome).not.toHaveBeenCalled();
  });

  it("redirects a signed-in non-Senior to the resolver", async () => {
    getSession.mockResolvedValue({ user: { id: "user-1" } });
    resolveRole.mockResolvedValue(ROLES.caregiver);
    await expect(SeniorDashboardPage()).rejects.toThrow("redirect:/post-auth");
    expect(loadSeniorHome).not.toHaveBeenCalled();
  });
});
