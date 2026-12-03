import { NextRequest } from "next/server";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ROLE_HINT_COOKIE } from "@/lib/role-routing";
import { proxy } from "./proxy";

// Preservation, Property 2 (senior-login-after-password-reset-fix, task 2).
// Observation-first: these assert what the UNFIXED proxy does today for every
// request outside the bug area, using an independent oracle written from the
// observed rules (not decideProxyRoute). They must pass before and after the
// fix. The bug area (excluded) is a signed-in Server Action POST (POST with a
// next-action header) to `/` or `/login`, with any hint. All values are fake.
// **Validates: Requirements 3.4, 3.7, 3.8, 3.9**

const SESSION_COOKIE = "better-auth.session_token=fake-token";
const DASHBOARDS = ["/caregiver", "/senior", "/partner"] as const;
type Hint = "caregiver" | "senior" | "partner" | "bogus" | null;

interface Input {
  pathname: string;
  method: string;
  hasNextAction: boolean;
  hasSession: boolean;
  hint: Hint;
  expired: boolean;
}

const segment = fc.stringMatching(/^[a-z0-9-]{1,8}$/);
const pathnameArb = fc.oneof(
  fc.constantFrom(
    "/",
    "/login",
    "/caregiver",
    "/senior",
    "/partner",
    "/post-auth",
    "/reset-password",
    "/verify",
    "/api/auth/session",
  ),
  fc.tuple(fc.constantFrom(...DASHBOARDS), segment).map(([base, rest]) => `${base}/${rest}`),
  segment.map((s) => `/${s}`),
);
const inputArb: fc.Arbitrary<Input> = fc.record({
  pathname: pathnameArb,
  method: fc.constantFrom("GET", "HEAD", "POST", "PUT", "DELETE"),
  hasNextAction: fc.boolean(),
  hasSession: fc.boolean(),
  hint: fc.constantFrom<Hint>(null, "caregiver", "senior", "partner", "bogus"),
  expired: fc.boolean(),
});

const isBouncePath = (p: string): boolean => p === "/" || p === "/login";
const dashboardOf = (p: string): string | undefined =>
  DASHBOARDS.find((d) => p === d || p.startsWith(`${d}/`));

/**
 * The fixed area: a signed-in non-navigation request (not GET/HEAD, or carrying
 * a next-action header) to `/` or `/login`. Covers the Server Action POST.
 */
const isBugArea = (i: Input): boolean =>
  isBouncePath(i.pathname) &&
  (!(i.method === "GET" || i.method === "HEAD") || i.hasNextAction) &&
  i.hasSession &&
  !i.expired;

const validHint = (hint: Hint): string | null =>
  hint === "caregiver" || hint === "senior" || hint === "partner" ? hint : null;

/** Expected redirect as `pathname[?from=...]`, or null for "next". */
const expected = (i: Input): string | null => {
  const dashboard = dashboardOf(i.pathname);
  const hint = validHint(i.hint);
  if (dashboard && !i.hasSession) return `/login?from=${encodeURIComponent(i.pathname)}`;
  if (i.hasSession && isBouncePath(i.pathname) && !i.expired)
    return hint ? `/${hint}` : "/post-auth";
  if (i.hasSession && hint && dashboard && dashboard !== `/${hint}`) return "/post-auth";
  return null;
};

const run = (i: Input) => {
  const cookies: string[] = [];
  if (i.hasSession) cookies.push(SESSION_COOKIE);
  if (i.hint) cookies.push(`${ROLE_HINT_COOKIE}=${i.hint}`);
  const headers: Record<string, string> = {};
  if (cookies.length) headers.cookie = cookies.join("; ");
  if (i.hasNextAction) headers["next-action"] = "fake-action-id";
  const query = i.expired ? "?session=expired" : "";
  const request = new NextRequest(`http://localhost:3000${i.pathname}${query}`, {
    method: i.method,
    headers,
  });
  const location = proxy(request).headers.get("location");
  if (!location) return null;
  const url = new URL(location);
  return `${url.pathname}${url.search}`;
};

describe("Property 2: proxy routing outside the bug area is unchanged", () => {
  it("matches the observed decision for every input outside the bug area", () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        fc.pre(!isBugArea(input));
        expect(run(input)).toBe(expected(input));
      }),
      { numRuns: 500 },
    );
  });

  it("GET / and GET /login with a session go to the hint dashboard or /post-auth", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("/", "/login"),
        fc.constantFrom<Hint>(null, "caregiver", "senior", "partner"),
        (pathname, hint) => {
          const base = { pathname, method: "GET", hasNextAction: false, hasSession: true, hint, expired: false };
          expect(run(base)).toBe(hint ? `/${hint}` : "/post-auth");
          expect(run({ ...base, expired: true })).toBeNull();
        },
      ),
    );
  });

  it("signed-out dashboards redirect to /login?from=<path> for any method", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...DASHBOARDS),
        fc.constantFrom("GET", "POST"),
        fc.constantFrom<Hint>(null, "caregiver", "senior", "partner"),
        (pathname, method, hint) => {
          const result = run({ pathname, method, hasNextAction: false, hasSession: false, hint, expired: false });
          expect(result).toBe(`/login?from=${encodeURIComponent(pathname)}`);
        },
      ),
    );
  });

  it("role mismatch redirects to /post-auth for GET and POST (Server Action) alike", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...DASHBOARDS),
        fc.constantFrom<Exclude<Hint, "bogus" | null>>("caregiver", "senior", "partner"),
        fc.constantFrom("GET", "POST"),
        fc.boolean(),
        (pathname, hint, method, hasNextAction) => {
          fc.pre(pathname !== `/${hint}`);
          const result = run({ pathname, method, hasNextAction, hasSession: true, hint, expired: false });
          expect(result).toBe("/post-auth");
        },
      ),
    );
  });

  it("/post-auth, /reset-password, /verify and /api/* are never redirected for a signed-in user", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("/post-auth", "/reset-password", "/verify", "/api/auth/session"),
        fc.constantFrom("GET", "POST"),
        fc.constantFrom<Hint>(null, "caregiver", "senior", "partner"),
        (pathname, method, hint) => {
          expect(
            run({ pathname, method, hasNextAction: method === "POST", hasSession: true, hint, expired: false }),
          ).toBeNull();
        },
      ),
    );
  });
});
