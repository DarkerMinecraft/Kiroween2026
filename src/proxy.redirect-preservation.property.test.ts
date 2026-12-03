import { NextRequest } from "next/server";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ROLE_HINT_COOKIE } from "@/lib/role-routing";
import { decideProxyRoute, proxy } from "./proxy";

// Preservation properties (add-senior-redirect-fix, task 2): decideProxyRoute
// output and the redirect path/query that `proxy` produces on non-0.0.0.0
// hosts. Feature: add-senior-redirect-fix, Property 3.
// **Validates: Requirements 3.4, 3.5**

const SESSION_COOKIE = "better-auth.session_token=fake-token";

const segment = fc.stringMatching(/^[a-z0-9-]{1,8}$/);
const pathnameArb = fc.oneof(
  fc.constantFrom("/", "/login", "/caregiver", "/senior", "/partner"),
  fc
    .tuple(fc.constantFrom("/caregiver", "/senior", "/partner"), segment)
    .map(([base, rest]) => `${base}/${rest}`),
  segment.map((s) => `/${s}`),
);
const hintArb = fc.constantFrom("caregiver", "senior", "partner", undefined);
const hostArb = fc
  .tuple(
    fc.constantFrom("localhost", "app.example.com", "example.org"),
    fc.integer({ min: 1000, max: 9999 }),
  )
  .map(([host, port]) => `${host}:${port}`);
const sessionExpiredArb = fc.boolean();

describe("proxy redirect path and query on non-0.0.0.0 hosts", () => {
  it("matches decideProxyRoute path and search params, and keeps the host", async () => {
    await fc.assert(
      fc.property(
        pathnameArb,
        fc.boolean(),
        hintArb,
        sessionExpiredArb,
        hostArb,
        (pathname, hasSession, hint, expired, host) => {
          const query = expired ? "?session=expired" : "";
          const cookies: string[] = [];
          if (hasSession) cookies.push(SESSION_COOKIE);
          if (hint) cookies.push(`${ROLE_HINT_COOKIE}=${hint}`);
          const request = new NextRequest(`http://${host}${pathname}${query}`, {
            headers: cookies.length ? { cookie: cookies.join("; ") } : {},
          });

          const decision = decideProxyRoute(
            pathname,
            hasSession,
            hint ?? null,
            new URLSearchParams(query),
          );
          const response = proxy(request);
          const location = response.headers.get("location");

          if (decision.type === "next") {
            expect(location).toBeNull();
            return;
          }
          expect(location).not.toBeNull();
          const target = new URL(location as string);
          expect(target.host).toBe(host);
          expect(target.pathname).toBe(decision.path);
          const expected = new URLSearchParams(decision.search ?? {});
          expect(target.searchParams.toString()).toBe(expected.toString());
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("decideProxyRoute routing decisions (Req 3.4, 3.5)", () => {
  it("signed-out protected paths go to /login?from=<path>", () => {
    fc.assert(
      fc.property(pathnameArb, hintArb, (pathname, hint) => {
        const decision = decideProxyRoute(pathname, false, hint ?? null, new URLSearchParams());
        const protectedPath = /^\/(caregiver|senior|partner)(\/|$)/.test(pathname);
        if (protectedPath)
          expect(decision).toEqual({
            type: "redirect",
            path: "/login",
            search: { from: pathname },
          });
        else expect(decision).toEqual({ type: "next" });
      }),
    );
  });

  it("signed-in users bounce from / and /login to their dashboard or /post-auth", () => {
    fc.assert(
      fc.property(fc.constantFrom("/", "/login"), hintArb, (pathname, hint) => {
        const decision = decideProxyRoute(pathname, true, hint ?? null, new URLSearchParams());
        expect(decision).toEqual({
          type: "redirect",
          path: hint ? `/${hint}` : "/post-auth",
        });
      }),
    );
  });

  it("session=expired stops the signed-in bounce", () => {
    fc.assert(
      fc.property(fc.constantFrom("/", "/login"), hintArb, (pathname, hint) => {
        const decision = decideProxyRoute(
          pathname,
          true,
          hint ?? null,
          new URLSearchParams("session=expired"),
        );
        expect(decision).toEqual({ type: "next" });
      }),
    );
  });

  it("role mismatch on a dashboard goes to /post-auth, a match passes", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("caregiver", "senior", "partner"),
        fc.constantFrom("caregiver", "senior", "partner"),
        (pathRole, hint) => {
          const decision = decideProxyRoute(
            `/${pathRole}`,
            true,
            hint,
            new URLSearchParams(),
          );
          expect(decision).toEqual(
            pathRole === hint
              ? { type: "next" }
              : { type: "redirect", path: "/post-auth" },
          );
        },
      ),
    );
  });
});
