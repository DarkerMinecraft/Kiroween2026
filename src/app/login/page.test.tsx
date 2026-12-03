import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { findAll, findByText } from "@/test/element-tree";

// No DOM environment in this repo: the page renders to static markup for the
// field checks, and the sign-up handler is read off the element tree with the
// React hooks stubbed. Server actions and the auth client are mocked.

const registerAccount = vi.fn();
const resolvePostAuthPath = vi.fn();
const signInEmail = vi.fn();
const assign = vi.fn();
const setPhoneError = vi.fn();
let roleValue = "caregiver";
let searchQuery = "mode=signup";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  // `role` is the only state that starts as "caregiver".
  // `phoneError` is the only state that starts as null.
  useState: (init: unknown) => [
    init === "caregiver" ? roleValue : init,
    init === null ? setPhoneError : vi.fn(),
  ],
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(searchQuery) }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/components/landing/site-nav", () => ({ MabelMark: () => <span /> }));
vi.mock("@/lib/auth-client", () => ({
  signIn: {
    email: (...args: unknown[]) => signInEmail(...args),
    username: vi.fn(),
  },
}));
vi.mock("@/app/actions/auth", () => ({
  registerAccount: (...args: unknown[]) => registerAccount(...args),
  resolvePostAuthPath: () => resolvePostAuthPath(),
}));

import { toast } from "sonner";
import LoginPage from "./page";

const loginForm = () => {
  const [element] = findAll(LoginPage(), (el) => typeof el.type === "function" && el.type.name === "LoginForm");
  return (element.type as () => React.ReactElement)();
};

beforeEach(() => {
  vi.clearAllMocks();
  roleValue = "caregiver";
  searchQuery = "mode=signup";
  vi.stubGlobal("window", { location: { assign } });
});

describe("sign-up form phone field", () => {
  it.each(["caregiver", "partner"])("renders a Phone number input for the %s role", (role) => {
    roleValue = role;
    const html = renderToStaticMarkup(<LoginPage />);
    expect(html).toContain(">Phone number</label>");
    expect(html).toMatch(/<input[^>]*id="phoneNumber"[^>]*type="tel"/);
  });

  it("offers both roles", () => {
    const html = renderToStaticMarkup(<LoginPage />);
    expect(html).toContain("Caregiver");
    expect(html).toContain("Partner");
  });
});

describe("sign-up submission", () => {
  it.each(["caregiver", "partner"])("sends %s registrations to /verify", async (role) => {
    roleValue = role;
    registerAccount.mockResolvedValue({ ok: true });
    signInEmail.mockResolvedValue({ error: null });

    const button = findByText(loginForm(), Button, "Create account");
    await (button.props.onClick as () => Promise<void>)();

    expect(registerAccount).toHaveBeenCalledWith(expect.objectContaining({ role }));
    expect(assign).toHaveBeenCalledWith("/verify");
  });

  it("does not navigate when registration fails", async () => {
    registerAccount.mockResolvedValue({ ok: false, message: "Enter a valid phone number" });

    const button = findByText(loginForm(), Button, "Create account");
    await (button.props.onClick as () => Promise<void>)();

    expect(signInEmail).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("shows a phoneNumber failure inline, keeps the toast, and clears the error on submit", async () => {
    registerAccount.mockResolvedValue({
      ok: false,
      field: "phoneNumber",
      message: "Enter a valid phone number",
    });

    const button = findByText(loginForm(), Button, "Create account");
    await (button.props.onClick as () => Promise<void>)();

    expect(setPhoneError).toHaveBeenNthCalledWith(1, null);
    expect(setPhoneError).toHaveBeenLastCalledWith("Enter a valid phone number");
    expect(toast.error).toHaveBeenCalledWith("Enter a valid phone number");
  });

  it("does not set the phone error for other fields", async () => {
    registerAccount.mockResolvedValue({ ok: false, field: "email", message: "Taken" });

    const button = findByText(loginForm(), Button, "Create account");
    await (button.props.onClick as () => Promise<void>)();

    expect(setPhoneError).toHaveBeenCalledTimes(1);
    expect(setPhoneError).toHaveBeenCalledWith(null);
  });
});

describe("sign-in navigation after success", () => {
  const signInClick = async () => {
    searchQuery = "";
    signInEmail.mockResolvedValue({ error: null });
    const button = findByText(loginForm(), Button, "Sign in");
    await (button.props.onClick as () => Promise<void>)();
  };

  it("navigates to the path resolvePostAuthPath returns", async () => {
    resolvePostAuthPath.mockResolvedValue("/senior");
    await signInClick();
    expect(assign).toHaveBeenCalledWith("/senior");
  });

  it("navigates to /post-auth when resolvePostAuthPath rejects", async () => {
    resolvePostAuthPath.mockRejectedValue(new Error("unexpected response"));
    await signInClick();
    expect(assign).toHaveBeenCalledWith("/post-auth");
  });
});

// Preservation (senior-login-after-password-reset-fix, Req 3.1): a rejected
// password keeps the user on /login with an error and never resolves a role.
describe("sign-in with a wrong password", () => {
  it("shows the error, stays on /login and does not call resolvePostAuthPath", async () => {
    searchQuery = "";
    signInEmail.mockResolvedValue({ error: { message: "Invalid email or password" } });

    const button = findByText(loginForm(), Button, "Sign in");
    await (button.props.onClick as () => Promise<void>)();

    expect(toast.error).toHaveBeenCalledWith("Invalid email or password");
    expect(toast.success).not.toHaveBeenCalled();
    expect(resolvePostAuthPath).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("falls back to a generic error message when the server gives none", async () => {
    searchQuery = "";
    signInEmail.mockResolvedValue({ error: {} });

    const button = findByText(loginForm(), Button, "Sign in");
    await (button.props.onClick as () => Promise<void>)();

    expect(toast.error).toHaveBeenCalledWith("Sign in failed");
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("sign-up page while sign-ups are closed", () => {
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SIGNUPS_OPEN", "false"));
  afterEach(() => vi.unstubAllEnvs());

  it("shows the sign-in form and a closed notice instead of the sign-up form", () => {
    const html = renderToStaticMarkup(<LoginPage />);
    expect(html).toContain("not accepting new accounts");
    expect(html).not.toContain(">Phone number</label>");
    expect(html).not.toContain("Create account");
    expect(html).toContain("Sign in");
  });

  it("hides the Create an account link on the sign-in page", () => {
    searchQuery = "";
    const html = renderToStaticMarkup(<LoginPage />);
    expect(html).not.toContain("mode=signup");
    expect(html).not.toContain("not accepting new accounts");
  });
});
