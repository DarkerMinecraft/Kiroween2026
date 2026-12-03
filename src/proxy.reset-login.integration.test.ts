import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Integration for senior-login-after-password-reset-fix: a real in-memory
// Better Auth instance (memory adapter), real reset + sign-in, then the proxy,
// resolvePostAuthPath and requireRole with a cookie jar that has NO role hint.
// Prisma is mocked only for the role lookup. All values are fake.
// **Validates: Requirements 1.1, 1.2, 1.3, 2.1, 2.2, 2.3**

const { prismaMock, cookieStore, jar, mailbox } = vi.hoisted(() => ({
  prismaMock: {
    caregiverProfile: { findUnique: vi.fn() },
    seniorProfile: { findUnique: vi.fn() },
    partnerProfile: { findUnique: vi.fn() },
    user: { findUnique: vi.fn(), update: vi.fn() },
  },
  cookieStore: {
    values: new Map<string, string>(),
    get(name: string) {
      const value = this.values.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set(name: string, value: string) {
      this.values.set(name, value);
    },
    delete(name: string) {
      this.values.delete(name);
    },
  },
  jar: { cookie: "" },
  mailbox: { token: "" },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth", async () => {
  const { betterAuth } = await import("better-auth");
  const { memoryAdapter } = await import("better-auth/adapters/memory");
  const auth = betterAuth({
    secret: "test-secret-test-secret-test-secret-1234",
    baseURL: "http://localhost:3000",
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: {
      enabled: true,
      sendResetPassword: async ({ token }) => {
        mailbox.token = token;
      },
    },
  });
  return { auth };
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers(jar.cookie ? { cookie: jar.cookie } : {}),
  cookies: async () => cookieStore,
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));
vi.mock("@/lib/verification-gate", () => ({
  checkVerificationGate: async () => ({ status: "verified" }),
}));

import { auth } from "@/lib/auth";
import { proxy } from "./proxy";
import { resolvePostAuthPath } from "@/app/actions/auth";
import { requireRole } from "@/lib/require-role";
import { ROLES } from "@/lib/constants";

let EMAIL = "senior@example.test";

const toCookieHeader = (headers: Headers): string =>
  headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

const request = (pathname: string, method: string, extra: Record<string, string> = {}) =>
  new NextRequest(`http://localhost:3000${pathname}`, {
    method,
    headers: { cookie: jar.cookie, ...extra },
  });

/** Creates the Senior with a throwaway password, as the caregiver invite does. */
const createSenior = async () => {
  const created = await auth.api.signUpEmail({
    body: { email: EMAIL, name: "Test Senior", password: "throwaway-password-0" },
  });
  prismaMock.seniorProfile.findUnique.mockResolvedValue({ id: "sen_1" });
  return created.user.id;
};

const resetPassword = async (newPassword: string) => {
  mailbox.token = "";
  await auth.api.requestPasswordReset({
    body: { email: EMAIL, redirectTo: "http://localhost:3000/reset-password" },
  });
  expect(mailbox.token).not.toBe("");
  await auth.api.resetPassword({ body: { newPassword, token: mailbox.token } });
};

const signInAndCheck = async (password: string) => {
  const { headers } = await auth.api.signInEmail({
    body: { email: EMAIL, password },
    returnHeaders: true,
  });
  jar.cookie = toCookieHeader(headers);
  expect(jar.cookie).toContain("session_token");
  expect(jar.cookie).not.toContain("scs_role");

  // The Server Action POST to /login carries a next-action header.
  const actionResponse = proxy(request("/login", "POST", { "next-action": "fake-id" }));
  expect(actionResponse.headers.get("location")).toBeNull();

  await expect(resolvePostAuthPath()).resolves.toBe("/senior");
  await expect(requireRole(ROLES.senior)).resolves.toMatchObject({ role: ROLES.senior });

  // Later navigation to the dashboard is not redirected by the proxy.
  expect(proxy(request("/senior", "GET")).headers.get("location")).toBeNull();
};

let emailCounter = 0;

beforeEach(() => {
  EMAIL = `senior${++emailCounter}@example.test`;
  cookieStore.values.clear();
  jar.cookie = "";
  vi.clearAllMocks();
  prismaMock.caregiverProfile.findUnique.mockResolvedValue(null);
  prismaMock.partnerProfile.findUnique.mockResolvedValue(null);
});

describe("Senior sign-in after a password reset (in-memory Better Auth)", () => {
  it("invite link path: reset, sign in, proxy, post-auth, requireRole", async () => {
    await createSenior();
    await resetPassword("brand-new-password-1");
    await signInAndCheck("brand-new-password-1");
  });

  it("forgot-password path: reset again, sign in, proxy, post-auth, requireRole", async () => {
    await createSenior();
    await resetPassword("first-chosen-password-1");
    await resetPassword("second-chosen-password-2");
    await signInAndCheck("second-chosen-password-2");
  });
});
