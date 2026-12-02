import { beforeEach, describe, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { findAll, findByText } from "@/test/element-tree";
import type { ReactNode } from "react";

// The repo has no DOM environment, so the client components are called as plain
// functions with the React hooks stubbed, and handlers are read off the
// returned element tree. Server actions are mocked; nothing is sent.

const resendVerificationEmail = vi.fn();
const sendPhoneVerificationCode = vi.fn();
const checkPhoneVerificationCode = vi.fn();
const refresh = vi.fn();
const transitions: Promise<unknown>[] = [];
let codeValue = "";
// Notice state (initial null) is kept per hook slot so a re-render sees what the handlers set.
const slots: unknown[] = [];
let slotIndex = 0;

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  // The code input is the only state that starts as an empty string.
  useState: (init: unknown) => {
    if (init === "") return [codeValue, vi.fn()];
    const index = slotIndex++;
    return [slots[index] ?? init, (value: unknown) => void (slots[index] = value)];
  },
  useTransition: () => [
    false,
    (fn: () => Promise<unknown>) => {
      const result = fn();
      transitions.push(result);
      return result;
    },
  ],
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/app/actions/verification", () => ({
  resendVerificationEmail: (...args: unknown[]) => resendVerificationEmail(...args),
  sendPhoneVerificationCode: (...args: unknown[]) => sendPhoneVerificationCode(...args),
  checkPhoneVerificationCode: (...args: unknown[]) => checkPhoneVerificationCode(...args),
}));

import { PhoneCodeForms, ResendEmailForm } from "./verify-forms";

beforeEach(() => {
  vi.clearAllMocks();
  transitions.length = 0;
  codeValue = "";
  slots.length = 0;
  slotIndex = 0;
});

describe("ResendEmailForm", () => {
  it("calls resendVerificationEmail when the resend button is clicked", async () => {
    resendVerificationEmail.mockResolvedValue({ ok: true });
    const tree = ResendEmailForm({});
    const button = findByText(tree, Button, "Resend email");

    await (button.props.onClick as () => Promise<void>)();

    expect(resendVerificationEmail).toHaveBeenCalledTimes(1);
    expect(sendPhoneVerificationCode).not.toHaveBeenCalled();
  });

  it("uses the label it is given", () => {
    const tree = ResendEmailForm({ label: "Send a new link" });
    expect(findByText(tree, Button, "Send a new link")).toBeDefined();
  });
});

describe("PhoneCodeForms", () => {
  it("submits the entered code to checkPhoneVerificationCode and refreshes on success", async () => {
    codeValue = "123456";
    checkPhoneVerificationCode.mockResolvedValue({ ok: true });
    const tree = PhoneCodeForms({ supportEmail: null });
    const [form] = findAll(tree, (el) => el.type === "form");
    const preventDefault = vi.fn();

    (form.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault });
    await Promise.all(transitions);

    expect(preventDefault).toHaveBeenCalled();
    expect(checkPhoneVerificationCode).toHaveBeenCalledWith("123456");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does not refresh when the code is rejected", async () => {
    codeValue = "000000";
    checkPhoneVerificationCode.mockResolvedValue({
      ok: false,
      message: "That code is incorrect or has expired",
    });
    const tree = PhoneCodeForms({ supportEmail: null });
    const [form] = findAll(tree, (el) => el.type === "form");

    (form.props.onSubmit as (event: { preventDefault: () => void }) => void)({
      preventDefault: vi.fn(),
    });
    await Promise.all(transitions);

    expect(checkPhoneVerificationCode).toHaveBeenCalledWith("000000");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("disables the verify button until six digits are entered", () => {
    codeValue = "123";
    const tree = PhoneCodeForms({ supportEmail: null });
    expect(findByText(tree, Button, "Verify phone").props.disabled).toBe(true);
  });

  it("calls sendPhoneVerificationCode from the new-code button", async () => {
    sendPhoneVerificationCode.mockResolvedValue({ ok: true });
    const tree = PhoneCodeForms({ supportEmail: "help@example.com" });
    const button = findByText(tree, Button, "Text me a new code");

    await (button.props.onClick as () => Promise<void>)();

    expect(sendPhoneVerificationCode).toHaveBeenCalledTimes(1);
    expect(resendVerificationEmail).not.toHaveBeenCalled();
    expect(checkPhoneVerificationCode).not.toHaveBeenCalled();
  });
});

const textOf = (node: unknown): string => {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  const el = node as { type?: unknown; props?: { children?: ReactNode } };
  // Local presentational components (NoticeText) are expanded; shadcn ones are not.
  if (typeof el.type === "function" && (el.type as { name?: string }).name === "NoticeText") {
    return textOf((el.type as (p: unknown) => unknown)(el.props));
  }
  return textOf(el.props?.children);
};

const submitCode = async (supportEmail: string | null = null) => {
  const [form] = findAll(PhoneCodeForms({ supportEmail }), (el) => el.type === "form");
  (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
  await Promise.all(transitions);
  slotIndex = 0;
  return PhoneCodeForms({ supportEmail });
};

const requestNewCode = async (supportEmail: string | null = null) => {
  const button = findByText(PhoneCodeForms({ supportEmail }), Button, "Text me a new code");
  await (button.props.onClick as () => Promise<void>)();
  slotIndex = 0;
  return PhoneCodeForms({ supportEmail });
};

describe("PhoneCodeForms notices", () => {
  it("shows the Prelude wrong-code message", async () => {
    codeValue = "000000";
    checkPhoneVerificationCode.mockResolvedValue({
      ok: false,
      message: "That code is incorrect or has expired",
    });
    expect(textOf(await submitCode())).toContain("That code is incorrect or has expired");
  });

  it("shows the too_many_checks wait message with the retry seconds", async () => {
    codeValue = "000000";
    checkPhoneVerificationCode.mockResolvedValue({
      ok: false,
      message: "Too many attempts.",
      retryAfterSeconds: 90,
    });
    const text = textOf(await submitCode());
    expect(text).toContain("Too many attempts.");
    expect(text).toContain("You can try again in 90 seconds.");
  });

  it("shows the wait message when a new code is requested too soon", async () => {
    sendPhoneVerificationCode.mockResolvedValue({
      ok: false,
      message: "Please wait a moment before requesting another code.",
      retryAfterSeconds: 30,
    });
    const text = textOf(await requestNewCode());
    expect(text).toContain("Please wait a moment before requesting another code.");
    expect(text).toContain("30 seconds");
    expect(text).not.toContain("contact support");
  });

  it("shows the email path and a support link when the number is blocked", async () => {
    sendPhoneVerificationCode.mockResolvedValue({
      ok: false,
      message: "We can't text this number. Verify with email or contact support.",
      blocked: true,
    });
    const tree = await requestNewCode("help@example.com");
    expect(textOf(tree)).toContain("We can't text this number.");
    expect(textOf(tree)).toContain("Verify your email instead");
    const [link] = findAll(tree, (el) => el.type === "a");
    expect(link.props.href).toBe("mailto:help@example.com");
  });

  it("falls back to plain support text when no support email is set", async () => {
    sendPhoneVerificationCode.mockResolvedValue({
      ok: false,
      message: "We can't text this number. Verify with email or contact support.",
      blocked: true,
    });
    const tree = await requestNewCode(null);
    expect(textOf(tree)).toContain("contact LetsHelp support");
    expect(findAll(tree, (el) => el.type === "a")).toHaveLength(0);
  });

  it("shows the pending message when Prelude is not configured", async () => {
    sendPhoneVerificationCode.mockResolvedValue({ ok: true, pending: true });
    expect(textOf(await requestNewCode())).toContain("Phone verification is pending");
  });
});
