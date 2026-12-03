import { NextRequest } from "next/server";
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Bug condition exploration, Property 1 (senior-login-after-password-reset-fix).
// Encodes EXPECTED behavior: the proxy must let the post-sign-in Server Action
// POST through. The proxy assertions FAIL on unfixed code. All values are fake.
// **Validates: Requirements 1.1, 1.2, 1.3**

const { authMock, prismaMock, cookieStore } = vi.hoisted(() => ({
  authMock: { api: { getSession: vi.fn() } },
  prismaMock: {
    caregiverProfile: { findUnique: vi.fn() },
    seniorProfile: { findUnique: vi.fn() },
    partnerProfile: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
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
}));

vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => cookieStore,
}));

import { proxy } from "./proxy";
import { resolvePostAuthPath } from "@/app/actions/auth";

const SESSION_COOKIE = "better-auth.session_token=fake-token";

/** Mirrors the helper in proxy.test.ts (kept local so that file's tests don't re-run). */
const makeRequest = (
  pathname: string,
  hint: string | null,
  init: { method?: string; headers?: Record<string, string> } = {},
): NextRequest => {
  const cookie = hint ? `${SESSION_COOKIE}; scs_role=${hint}` : SESSION_COOKIE;
  return new NextRequest(`http://localhost:3000${pathname}`, {
    method: init.method ?? "GET",
    headers: { cookie, ...init.headers },
  });
};

const redirectPath = (response: Response): string | null => {
  const location = response.headers.get("location");
  return location ? new URL(location).pathname : null;
};

describe("Property 1: proxy lets the post-sign-in Server Action POST through", () => {
  it("returns next (no redirect) for a signed-in POST with next-action on / or /login, any hint", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("/login", "/"),
        fc.constantFrom<string | null>(null, "caregiver", "partner", "senior"),
        (pathname, hint) => {
          const response = proxy(
            makeRequest(pathname, hint, {
              method: "POST",
              headers: { "next-action": "fake-action-id" },
            }),
          );
          expect(redirectPath(response)).toBeNull();
        },
      ),
    );
  });

  it("first sign-in (no hint) POST /login is not redirected to /post-auth", () => {
    const response = proxy(
      makeRequest("/login", null, {
        method: "POST",
        headers: { "next-action": "fake-action-id" },
      }),
    );
    expect(redirectPath(response)).toBeNull();
  });
});

describe("Sanity: resolvePostAuthPath for a Senior (rules out the no-role cause)", () => {
  beforeEach(() => {
    cookieStore.values.clear();
    vi.clearAllMocks();
  });

  it("returns /senior when the user has a SeniorProfile", async () => {
    authMock.api.getSession.mockResolvedValue({
      user: { id: "u_sen", email: "senior@example.test" },
      session: { id: "s_1" },
    });
    prismaMock.caregiverProfile.findUnique.mockResolvedValue(null);
    prismaMock.partnerProfile.findUnique.mockResolvedValue(null);
    prismaMock.seniorProfile.findUnique.mockResolvedValue({ id: "sen_1" });

    await expect(resolvePostAuthPath()).resolves.toBe("/senior");
    expect(cookieStore.values.get("scs_role")).toBe("senior");
  });
});
