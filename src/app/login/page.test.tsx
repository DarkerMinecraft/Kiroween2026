import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  // `role` is the only state that starts as "caregiver".
  // `phoneError` is the only state that starts as null.
  useState: (init: unknown) => [
    init === "caregiver" ? roleValue : init,
    init === null ? setPhoneError : vi.fn(),
  ],
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("mode=signup") }));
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
