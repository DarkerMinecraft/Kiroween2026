import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Renders each Settings client island to static markup with useDashboardAction
// stubbed to a chosen pending/failure state. Dialog parts render inline so the
// dialog bodies are visible. Server actions are mocked. All data is fake.

interface HookState {
  isPending: boolean;
  failure: { ok: false; message?: string; field?: string } | null;
}
const hook: HookState = { isPending: false, failure: null };

vi.mock("@/app/(dashboard)/caregiver/_components/use-dashboard-action", () => ({
  useDashboardAction: () => ({
    run: vi.fn(),
    isPending: hook.isPending,
    failure: hook.failure,
    clearFailure: vi.fn(),
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/actions/acceptance", () => ({ acceptCurrentLegalVersion: vi.fn() }));
vi.mock("@/app/actions/settings-billing", () => ({
  cancelMySubscription: vi.fn(),
  resumeMySubscription: vi.fn(),
  openBillingPortal: vi.fn(),
}));
vi.mock("@/app/actions/settings-consent", () => ({ withdrawMyConsent: vi.fn() }));
vi.mock("@/app/actions/account-deletion", () => ({ deleteMyAccount: vi.fn() }));
vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: Pass,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogFooter: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
    DialogTrigger: () => null,
  };
});

import { AcceptButton } from "./accept-button";
import { BillingPortalButton } from "./billing-portal-button";
import { DeleteAccountDialog } from "./delete-account-dialog";
import { DownloadDataButton } from "./download-data-button";
import { CancelSubscriptionButton, KeepSubscriptionButton } from "./subscription-buttons";
import { WithdrawConsentDialog } from "./withdraw-consent-dialog";

const FAILURE = { ok: false, message: "Fake failure message." } as const;

const idle = () => {
  hook.isPending = false;
  hook.failure = null;
};
const pending = () => {
  hook.isPending = true;
  hook.failure = null;
};
const failed = () => {
  hook.isPending = false;
  hook.failure = FAILURE;
};

/** The opening tag of the first <button> containing the label. */
const buttonTag = (html: string, label: string): string => {
  const buttons = html.match(/<button[^>]*>[\s\S]*?<\/button>/g) ?? [];
  const found = buttons.find((button) => button.includes(label));
  if (!found) throw new Error(`no button with "${label}" in ${html}`);
  return found.slice(0, found.indexOf(">") + 1);
};
const isDisabled = (tag: string) => /\sdisabled(=|\s|>)/.test(tag);

beforeEach(idle);

interface SimpleCase {
  name: string;
  render: () => ReactNode;
  idleLabel: string;
  pendingLabel: string;
}

const simple: SimpleCase[] = [
  {
    name: "AcceptButton",
    render: () => <AcceptButton />,
    idleLabel: "Accept the current Terms and Privacy Policy",
    pendingLabel: "Saving…",
  },
  {
    name: "DownloadDataButton",
    render: () => <DownloadDataButton />,
    idleLabel: "Download my data",
    pendingLabel: "Preparing your file…",
  },
  {
    name: "BillingPortalButton",
    render: () => <BillingPortalButton />,
    idleLabel: "Manage billing and payment method",
    pendingLabel: "Opening billing…",
  },
  {
    name: "KeepSubscriptionButton",
    render: () => <KeepSubscriptionButton subscriptionId="sub-1" periodEndLabel="December 2, 2026" />,
    idleLabel: "Keep subscription",
    pendingLabel: "Keeping subscription…",
  },
];

describe.each(simple)("$name", ({ render, idleLabel, pendingLabel }) => {
  it("is enabled with no error when idle", () => {
    const html = renderToStaticMarkup(render());
    expect(isDisabled(buttonTag(html, idleLabel))).toBe(false);
    expect(html).not.toContain('role="alert"');
  });

  it("is disabled with a progress label while pending", () => {
    pending();
    const html = renderToStaticMarkup(render());
    expect(isDisabled(buttonTag(html, pendingLabel))).toBe(true);
    expect(html).not.toContain(idleLabel);
  });

  it("shows the failure message inline next to the control", () => {
    failed();
    const html = renderToStaticMarkup(render());
    expect(html).toContain('role="alert"');
    expect(html).toContain("Fake failure message.");
    expect(isDisabled(buttonTag(html, idleLabel))).toBe(false);
  });
});

describe("KeepSubscriptionButton", () => {
  it("shows the end date", () => {
    expect(
      renderToStaticMarkup(
        <KeepSubscriptionButton subscriptionId="sub-1" periodEndLabel="December 2, 2026" />,
      ),
    ).toContain("Ends on December 2, 2026.");
  });
});

describe("confirm dialogs (cancel subscription, withdraw consent)", () => {
  const cancel = () => (
    <CancelSubscriptionButton subscriptionId="sub-1" periodEndLabel="December 2, 2026" />
  );

  it("name the period end and the confirm label in the cancel dialog", () => {
    const html = renderToStaticMarkup(cancel());
    expect(html).toContain("Protection stays on until December 2, 2026");
    expect(html).toContain("Cancel at period end");
  });

  it.each([
    ["cancel subscription", cancel, "Cancel at period end"],
    ["withdraw consent", () => <WithdrawConsentDialog />, "Withdraw consent"],
  ])("%s: disables both buttons and shows Working… while pending", (_n, render, confirm) => {
    pending();
    const html = renderToStaticMarkup(render());
    expect(isDisabled(buttonTag(html, "Keep"))).toBe(true);
    expect(isDisabled(buttonTag(html, "Working…"))).toBe(true);
    expect(html).not.toContain(confirm);
  });

  it.each([
    ["cancel subscription", cancel],
    ["withdraw consent", () => <WithdrawConsentDialog />],
  ])("%s: shows the failure inline", (_n, render) => {
    failed();
    const html = renderToStaticMarkup(render());
    expect(html).toContain('role="alert"');
    expect(html).toContain("Fake failure message.");
  });
});

describe("DeleteAccountDialog", () => {
  const preview = {
    willOrphanSeniors: [{ seniorId: "s1", displayName: "Fake Orphan" }],
    soleCaregiverOfOwnSeniors: [{ seniorId: "s1", displayName: "Fake Orphan" }],
  };
  const empty = { willOrphanSeniors: [], soleCaregiverOfOwnSeniors: [] };

  it("keeps submit disabled until the phrase and password are typed", () => {
    const html = renderToStaticMarkup(<DeleteAccountDialog preview={empty} />);
    expect(isDisabled(buttonTag(html, "Delete my account"))).toBe(true);
    expect(html).not.toContain("Also delete accounts you created");
    expect(html).not.toContain("will have no caregiver left");
  });

  it("lists orphaned seniors and the optional also-delete choices", () => {
    const html = renderToStaticMarkup(<DeleteAccountDialog preview={preview} />);
    expect(html).toContain("These people will have no caregiver left:");
    expect(html).toContain("Also delete accounts you created");
    expect(html).toContain("Fake Orphan");
  });

  it("disables inputs and both buttons and shows Deleting… while pending", () => {
    pending();
    const html = renderToStaticMarkup(<DeleteAccountDialog preview={preview} />);
    expect(isDisabled(buttonTag(html, "Deleting…"))).toBe(true);
    expect(isDisabled(buttonTag(html, "Keep my account"))).toBe(true);
    expect(isDisabled(html.match(/<input[^>]*id="delete-phrase"[^>]*>/)![0])).toBe(true);
    expect(isDisabled(html.match(/<input[^>]*id="delete-password"[^>]*>/)![0])).toBe(true);
  });

  it("shows the failure inline", () => {
    failed();
    const html = renderToStaticMarkup(<DeleteAccountDialog preview={empty} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Fake failure message.");
  });
});
