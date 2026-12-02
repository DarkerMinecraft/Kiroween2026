import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Renders the async server component to static markup with the session, status
// and client forms mocked. All data is fake.

const getActualRole = vi.fn();
const getVerificationStatus = vi.fn();
const isPreludeConfigured = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("@/lib/session-role", () => ({ getActualRole: () => getActualRole() }));
vi.mock("@/app/actions/verification", () => ({
  getVerificationStatus: () => getVerificationStatus(),
}));
vi.mock("@/lib/verification-service", () => ({ isPreludeConfigured: () => isPreludeConfigured() }));
vi.mock("./verify-forms", () => ({
  ResendEmailForm: ({ label }: { label?: string }) => (
    <button type="button" data-testid="resend-email">
      {label ?? "Resend email"}
    </button>
  ),
  PhoneCodeForms: () => <form data-testid="phone-code-forms" />,
}));

import { VerifyContent as VerifyPage } from "./page";

const render = async (search: Record<string, string> = {}) =>
  renderToStaticMarkup(await VerifyPage({ searchParams: Promise.resolve(search) }));

beforeEach(() => {
  vi.clearAllMocks();
  getActualRole.mockResolvedValue({ status: "ok", role: "caregiver", userId: "u1" });
  getVerificationStatus.mockResolvedValue({
    emailVerified: false,
    phoneVerified: false,
    maskedPhone: "•••• 0199",
  });
  isPreludeConfigured.mockReturnValue(true);
});

describe("VerifyPage", () => {
  it("shows the resend email button and the code forms when Prelude is configured", async () => {
    const html = await render();
    expect(html).toContain('data-testid="resend-email"');
    expect(html).toContain("Resend email");
    expect(html).toContain('data-testid="phone-code-forms"');
    expect(html).toContain("0199");
  });

  it("offers a new link when the email link is invalid or expired", async () => {
    const html = await render({ email: "invalid" });
    expect(html).toContain("That link is invalid or has expired");
    expect(html).toContain("Send a new link");
  });

  it("confirms the email after a valid link", async () => {
    const html = await render({ email: "confirmed" });
    expect(html).toContain("Your email is confirmed.");
    expect(html).not.toContain("invalid or has expired");
  });

  it("shows a pending state and no code forms when Prelude is not configured", async () => {
    isPreludeConfigured.mockReturnValue(false);
    const html = await render();
    expect(html).toContain("Phone verification is pending");
    expect(html).not.toContain('data-testid="phone-code-forms"');
  });

  it("keys the pending state off PRELUDE_API_KEY alone", async () => {
    isPreludeConfigured.mockImplementation(() => Boolean(process.env.PRELUDE_API_KEY));
    vi.stubEnv("PRELUDE_API_KEY", "");
    expect(await render()).toContain("Phone verification is pending");

    vi.stubEnv("PRELUDE_API_KEY", "fake-prelude-key");
    const html = await render();
    expect(html).toContain('data-testid="phone-code-forms"');
    expect(html).not.toContain("Phone verification is pending");
    vi.unstubAllEnvs();
  });

  it("shows the masked phone and never an unmasked number", async () => {
    const html = await render();
    expect(html).toContain("We text a 6-digit code to");
    expect(html).not.toMatch(/\d{7,}/);
  });

  it("redirects signed-out visitors to /login", async () => {
    getActualRole.mockResolvedValue({ status: "signed_out" });
    await expect(render()).rejects.toThrow("redirect:/login");
  });

  it("redirects to the dashboard once both are verified", async () => {
    getVerificationStatus.mockResolvedValue({ emailVerified: true, phoneVerified: true });
    await expect(render()).rejects.toThrow("redirect:/caregiver");
  });
});
