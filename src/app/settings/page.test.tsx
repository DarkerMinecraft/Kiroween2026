import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ROLES, type Role } from "@/lib/constants";
import type { AccountSummary } from "@/lib/settings/account-summary";

// Renders the async server components to static markup with the session,
// loaders and client islands mocked. All data is fake.

const requireAnyRole = vi.fn();
const loadAccountSummary = vi.fn();
const getMyAcceptanceStatus = vi.fn();
const getDeletionPreview = vi.fn();
const listMySubscriptions = vi.fn();
const getLinkedSeniorsConsent = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("@/lib/require-role", () => ({ requireAnyRole: () => requireAnyRole() }));
vi.mock("@/lib/settings/account-summary", () => ({
  loadAccountSummary: (...args: unknown[]) => loadAccountSummary(...args),
}));
vi.mock("@/app/actions/acceptance", () => ({
  getMyAcceptanceStatus: () => getMyAcceptanceStatus(),
}));
vi.mock("@/app/actions/account-deletion", () => ({
  getDeletionPreview: () => getDeletionPreview(),
}));
vi.mock("@/app/actions/settings-billing", () => ({
  listMySubscriptions: () => listMySubscriptions(),
}));
vi.mock("@/app/actions/settings-consent", () => ({
  getLinkedSeniorsConsent: () => getLinkedSeniorsConsent(),
}));
vi.mock("@/components/dashboard/sign-out-button", () => ({ SignOutButton: () => null }));
vi.mock("./_components/accept-button", () => ({ AcceptButton: () => <i data-island="accept" /> }));
vi.mock("./_components/billing-portal-button", () => ({
  BillingPortalButton: () => <i data-island="portal" />,
}));
vi.mock("./_components/delete-account-dialog", () => ({
  DeleteAccountDialog: () => <i data-island="delete" />,
}));
vi.mock("./_components/download-data-button", () => ({
  DownloadDataButton: () => <i data-island="download" />,
}));
vi.mock("./_components/subscription-buttons", () => ({
  CancelSubscriptionButton: () => <i data-island="cancel" />,
  KeepSubscriptionButton: () => <i data-island="keep" />,
}));
vi.mock("./_components/withdraw-consent-dialog", () => ({
  WithdrawConsentDialog: () => <i data-island="withdraw" />,
}));

import SettingsPage from "./page";
import { SettingsLink } from "@/components/dashboard/settings-link";

const CURRENT = {
  legalVersion: "v1",
  acceptedAt: new Date("2026-01-02T10:00:00Z"),
  isCurrent: true,
  acceptedOnUsersBehalf: false,
};

const account = (overrides: Partial<AccountSummary> = {}): AccountSummary => ({
  name: "Fake Person",
  email: "person@example.com",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  emailVerified: true,
  phoneVerified: true,
  verificationPhone: "+15550100001",
  linkCount: 2,
  senior: null,
  ...overrides,
});

const seniorAccount = (): AccountSummary =>
  account({
    email: "fake-senior@example.com",
    linkCount: null,
    verificationPhone: null,
    senior: {
      textSize: "extra_large",
      contrastMode: "high",
      consent: { withdrawn: false, consentedAt: new Date("2026-01-03T00:00:00Z") },
      payerNames: ["Pat Payer"],
    },
  });

const sub = {
  subscriptionId: "sub-1",
  plan: "family" as const,
  monthlyPriceCents: 1500,
  state: "active",
  cancelAtPeriodEnd: false,
  periodEndAt: new Date("2099-12-02T00:00:00Z"),
  assignedSeniorLabel: "Fake Senior",
  quantity: null,
  periodEndUnavailable: false,
  freeSeat: false,
  billedByStripe: true,
};

const render = async (
  role: Role,
  summary: AccountSummary,
  opts: { acceptance?: unknown; subs?: unknown[]; linked?: unknown[] } = {},
): Promise<string> => {
  requireAnyRole.mockResolvedValue({ userId: "user-1", role });
  loadAccountSummary.mockResolvedValue(summary);
  getMyAcceptanceStatus.mockResolvedValue(opts.acceptance === undefined ? CURRENT : opts.acceptance);
  getDeletionPreview.mockResolvedValue({ willOrphanSeniors: [], soleCaregiverOfOwnSeniors: [] });
  listMySubscriptions.mockResolvedValue(opts.subs ?? []);
  getLinkedSeniorsConsent.mockResolvedValue(opts.linked ?? []);
  return renderToStaticMarkup((await SettingsPage()) as ReactElement);
};

beforeEach(() => vi.clearAllMocks());

describe("Settings page: Senior", () => {
  it("has no Billing section and shows who pays instead", async () => {
    const html = await render(ROLES.senior, seniorAccount());
    expect(html).not.toContain("settings-billing");
    expect(html).not.toContain(">Billing<");
    expect(html).not.toContain('data-island="portal"');
    expect(listMySubscriptions).not.toHaveBeenCalled();
    expect(html).toContain("Who pays for your protection");
    expect(html).toContain("Your protection is paid for by Pat Payer.");
  });

  it("shows own consent with a withdraw control, hides the placeholder email, and uses saved text size and contrast", async () => {
    const html = await render(ROLES.senior, seniorAccount());
    expect(html).toContain("Call screening consent");
    expect(html).toContain('data-island="withdraw"');
    expect(html).not.toContain("senior.mabel.invalid");
    expect(html).toContain("fake-senior");
    expect(html).toContain("text-2xl");
    expect(html).toContain("ring-black");
    expect(html).not.toContain("Consent of the people you protect");
  });
});

describe("Settings page: Caregiver and Partner", () => {
  it("Caregiver sees Billing, a portal control, linked-senior consent read-only and no withdraw control", async () => {
    const html = await render(ROLES.caregiver, account(), {
      subs: [sub],
      linked: [
        { seniorId: "s1", displayName: "Fake Senior", status: "withdrawn", consentedAt: null },
      ],
    });
    expect(html).toContain("settings-billing");
    expect(html).toContain("Family plan");
    expect(html).toContain('data-island="portal"');
    expect(html).toContain('data-island="cancel"');
    expect(html).toContain("Linked seniors");
    expect(html).toContain("Consent of the people you protect");
    expect(html).toContain("Withdrawn");
    expect(html).not.toContain('data-island="withdraw"');
    expect(html).not.toContain("Who pays for your protection");
  });

  it("Partner sees Billing and 'Active members' and no linked-senior consent list", async () => {
    const html = await render(ROLES.partner, account(), {
      subs: [{ ...sub, plan: "partner", assignedSeniorLabel: null, quantity: 3 }],
    });
    expect(html).toContain("settings-billing");
    expect(html).toContain("Partner plan");
    expect(html).toContain("Active members");
    expect(html).not.toContain("Consent of the people you protect");
    expect(getLinkedSeniorsConsent).toHaveBeenCalledTimes(0);
  });

  it("shows Keep for a scheduled cancellation and no Cancel", async () => {
    const html = await render(ROLES.caregiver, account(), {
      subs: [{ ...sub, cancelAtPeriodEnd: true }],
    });
    expect(html).toContain('data-island="keep"');
    expect(html).not.toContain('data-island="cancel"');
    expect(html).toContain("Ends on");
  });

  it("shows a free seat as free, with no Cancel or Keep", async () => {
    const html = await render(ROLES.caregiver, account(), {
      subs: [{ ...sub, monthlyPriceCents: 0, freeSeat: true, billedByStripe: false }],
    });
    expect(html).toContain("Free seat");
    expect(html).not.toContain("$0.00");
    expect(html).not.toContain('data-island="cancel"');
    expect(html).not.toContain('data-island="keep"');
  });

  it("shows no Cancel for a demo trial, which Stripe does not bill", async () => {
    const html = await render(ROLES.caregiver, account(), {
      subs: [{ ...sub, state: "trial", billedByStripe: false }],
    });
    expect(html).not.toContain('data-island="cancel"');
    expect(html).not.toContain("Free seat");
  });

  it("shows an empty-billing message without subscriptions", async () => {
    const html = await render(ROLES.caregiver, account());
    expect(html).toContain("You have no subscription yet.");
  });
});

describe("Settings page: shared sections", () => {
  it("shows the masked phone, data controls, privacy mailto links and new-tab legal links", async () => {
    const html = await render(ROLES.caregiver, account());
    expect(html).not.toContain("+15550100001");
    expect(html).toContain("0001");
    expect(html).toContain('data-island="download"');
    expect(html).toContain('data-island="delete"');
    expect(html).toContain("mailto:privacy@");
    expect(html).toContain('href="/terms" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('href="/privacy" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain("does not sell your personal data");
  });
});

describe("Settings page: acceptance notice (Req 4.1)", () => {
  it.each([
    ["no record", { legalVersion: null, acceptedAt: null, isCurrent: false, acceptedOnUsersBehalf: false }],
    ["stale record", { ...CURRENT, legalVersion: "old", isCurrent: false }],
    ["signed-out status", null],
  ])("shows the notice and Accept control for %s", async (_name, acceptance) => {
    const html = await render(ROLES.caregiver, account(), { acceptance });
    expect(html).toContain("Please review and accept the");
    expect(html).toContain('data-island="accept"');
  });

  it("hides the notice and shows the acceptance date when current", async () => {
    const html = await render(ROLES.caregiver, account());
    expect(html).not.toContain('data-island="accept"');
    expect(html).toContain("You accepted version v1 on January 2, 2026.");
  });

  it("says a caregiver accepted on a Senior's behalf", async () => {
    const html = await render(ROLES.senior, seniorAccount(), {
      acceptance: { ...CURRENT, acceptedOnUsersBehalf: true },
    });
    expect(html).toContain("A caregiver accepted this on your behalf");
  });
});

describe("Dashboard banner and Settings link (Req 1.4, 4.1)", () => {
  it("SettingsLink points to /settings", () => {
    const html = renderToStaticMarkup(<SettingsLink />);
    expect(html).toContain('href="/settings"');
    expect(html).toContain("Settings");
    expect(html).toContain("min-h-11");
  });

  it("AcceptanceBanner renders a non-blocking alert linking to Settings when not current", async () => {
    vi.resetModules();
    vi.doMock("@/app/actions/acceptance", () => ({
      getMyAcceptanceStatus: async () => ({ ...CURRENT, isCurrent: false }),
    }));
    const { AcceptanceBanner } = await import("@/components/dashboard/acceptance-banner");
    const html = renderToStaticMarkup((await AcceptanceBanner()) as ReactElement);
    expect(html).toContain('role="alert"');
    expect(html).toContain('href="/settings"');
    expect(html).toContain("Review and accept in Settings");
  });

  it.each([
    ["current", async () => CURRENT],
    ["signed out", async () => null],
    ["failing", async () => Promise.reject(new Error("boom"))],
  ])("AcceptanceBanner renders nothing when status is %s", async (_n, status) => {
    vi.resetModules();
    vi.doMock("@/app/actions/acceptance", () => ({ getMyAcceptanceStatus: status }));
    const { AcceptanceBanner } = await import("@/components/dashboard/acceptance-banner");
    expect(await AcceptanceBanner()).toBeNull();
  });

  it.each(["caregiver", "senior", "partner"])("%s dashboard renders SettingsLink and AcceptanceBanner", (name) => {
    const source = readFileSync(
      join(process.cwd(), "src", "app", "(dashboard)", name, "page.tsx"),
      "utf8",
    );
    expect(source).toMatch(/<SettingsLink\b/);
    expect(source).toMatch(/<AcceptanceBanner\b/);
  });
});
