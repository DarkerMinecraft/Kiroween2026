import { NextRequest } from "next/server";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { dashboardPathForRole, roleFromHint, roleOfPath } from "@/lib/role-routing";
import type { Role } from "@/lib/constants";
import { decideProxyRoute, proxy, type ProxyDecision } from "./proxy";

// Fix tests for senior-login-after-password-reset-fix, task 3.1. All values fake.
// **Validates: Requirements 1.1, 1.2, 1.3, 2.1, 2.2, 3.4, 3.7, 3.8**

const HINTS: ReadonlyArray<Role | null> = [null, "caregiver", "partner", "senior"];
const SESSION_COOKIE = "better-auth.session_token=fake-token";

/** Reference copy of `decideProxyRoute` before the fix (no isNavigation). */
const oldDecide = (
  pathname: string,
  hasSession: boolean,
  hintRole: Role | null,
  searchParams: URLSearchParams,
): ProxyDecision => {
  const prefixes = ["/caregiver", "/senior", "/partner"];
  const isProtected = prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (isProtected && !hasSession)
    return { type: "redirect", path: "/login", search: { from: pathname } };
  if (
    hasSession &&
    (pathname === "/login" || pathname === "/") &&
    searchParams.get("session") !== "expired"
  )
    return {
      type: "redirect",
      path: hintRole ? dashboardPathForRole(hintRole) : "/post-auth",
    };
  if (hasSession && hintRole && isProtected && roleOfPath(pathname) !== hintRole)
    return { type: "redirect", path: "/post-auth" };
  return { type: "next" };
};

const makeRequest = (
  pathname: string,
  hint: string | null,
  method = "GET",
  headers: Record<string, string> = {},
): NextRequest =>
  new NextRequest(`http://localhost:3000${pathname}`, {
    method,
    headers: {
      cookie: hint ? `${SESSION_COOKIE}; scs_role=${hint}` : SESSION_COOKIE,
      ...headers,
    },
  });

const isRedirect = (response: Response): boolean => response.headers.has("location");

describe("decideProxyRoute with isNavigation = false", () => {
  it.each(["/", "/login"])("returns next for signed-in %s for every hint", (pathname) => {
    for (const hint of HINTS)
      expect(decideProxyRoute(pathname, true, hint, new URLSearchParams(), false)).toEqual({
        type: "next",
      });
  });

  it("still guards signed-out dashboards", () => {
    expect(decideProxyRoute("/senior", false, null, new URLSearchParams(), false)).toEqual({
      type: "redirect",
      path: "/login",
      search: { from: "/senior" },
    });
  });
});

describe("proxy navigation detection", () => {
  it("treats a next-action header as non-navigation", () => {
    expect(isRedirect(proxy(makeRequest("/login", null, "GET", { "next-action": "x" })))).toBe(false);
  });

  it.each(["POST", "PUT", "DELETE", "PATCH"])("treats %s as non-navigation", (method) => {
    expect(isRedirect(proxy(makeRequest("/", "senior", method)))).toBe(false);
  });

  it.each(["GET", "HEAD"])("treats %s as navigation", (method) => {
    expect(isRedirect(proxy(makeRequest("/login", null, method)))).toBe(true);
  });
});

describe("property: fix preserves navigation decisions", () => {
  it("isNavigation = true equals the old decision for any path, session and hint", () => {
    const segment = fc.stringMatching(/^[a-z0-9-]{1,8}$/);
    const pathArb = fc.oneof(
      fc.constantFrom("/", "/login", "/caregiver", "/senior", "/partner", "/post-auth"),
      segment.map((s) => `/${s}`),
      fc.constantFrom("/caregiver", "/senior", "/partner").chain((b) => segment.map((s) => `${b}/${s}`)),
    );
    fc.assert(
      fc.property(
        pathArb,
        fc.boolean(),
        fc.constantFrom(...HINTS),
        fc.boolean(),
        (pathname, hasSession, hint, expired) => {
          const params = new URLSearchParams(expired ? "session=expired" : "");
          expect(decideProxyRoute(pathname, hasSession, hint, params, true)).toEqual(
            oldDecide(pathname, hasSession, hint, params),
          );
          expect(decideProxyRoute(pathname, hasSession, hint, params)).toEqual(
            oldDecide(pathname, hasSession, hint, params),
          );
        },
      ),
    );
  });

  it("any signed-in Server Action POST to / or /login yields next", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("/", "/login"),
        fc.constantFrom<string | null>(...HINTS),
        fc.stringMatching(/^[a-f0-9]{8,40}$/),
        (pathname, hint, actionId) => {
          expect(
            isRedirect(proxy(makeRequest(pathname, hint, "POST", { "next-action": actionId }))),
          ).toBe(false);
          expect(roleFromHint(hint ?? undefined)).toBe(hint);
        },
      ),
    );
  });
});
