import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import {
  ROLE_HINT_COOKIE,
  dashboardPathForRole,
  roleFromHint,
  roleOfPath,
} from "@/lib/role-routing";
import type { Role } from "@/lib/constants";

/**
 * Proxy (Next.js 16's renamed Middleware) for optimistic auth routing.
 *
 * Lives in `src/` so it loads with the `src/app` layout. It reads only
 * cookies, never the database. The authoritative role check is server-side
 * (`/post-auth` resolver and `requireRole`); the `scs_role` hint is advisory
 * and is never used to grant access.
 *
 * Behavior (see {@link decideProxyRoute}):
 * - Unauthenticated request to a dashboard: `/login?from=<path>`.
 * - Signed-in request to `/` or `/login`: the hint's dashboard, or
 *   `/post-auth` when the hint is missing or invalid. Skipped when
 *   `?session=expired`, which breaks the loop when the session cookie exists
 *   but the session row does not.
 * - Signed-in request to a dashboard whose role differs from a valid hint:
 *   `/post-auth`, so the database decides.
 */

/** Dashboard route prefixes that require an authenticated session. */
const PROTECTED_PREFIXES = ["/caregiver", "/senior", "/partner"] as const;

const LOGIN_PATH = "/login";
const HOME_PATH = "/";
const POST_AUTH_PATH = "/post-auth";

/** Public routes a signed-in user is bounced away from. */
const SIGNED_IN_REDIRECT_PATHS: readonly string[] = [LOGIN_PATH, HOME_PATH];

/** True when `pathname` is (or sits under) one of the protected dashboards. */
const isProtectedPath = (pathname: string): boolean =>
  PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

export type ProxyDecision =
  | { type: "next" }
  | { type: "redirect"; path: string; search?: Record<string, string> };

/**
 * Pure routing decision, free of Next types so it can be tested directly.
 * `hintRole` must already be parsed with `roleFromHint`.
 */
export const decideProxyRoute = (
  pathname: string,
  hasSession: boolean,
  hintRole: Role | null,
  searchParams: URLSearchParams,
  isNavigation = true,
): ProxyDecision => {
  if (isProtectedPath(pathname) && !hasSession)
    return { type: "redirect", path: LOGIN_PATH, search: { from: pathname } };

  // Only page navigations are bounced. A Server Action POST to `/` or `/login`
  // (for example `resolvePostAuthPath` right after sign-in) must reach its
  // handler: a redirect would swallow the action response.
  if (
    isNavigation &&
    hasSession &&
    SIGNED_IN_REDIRECT_PATHS.includes(pathname) &&
    searchParams.get("session") !== "expired"
  )
    return {
      type: "redirect",
      path: hintRole ? dashboardPathForRole(hintRole) : POST_AUTH_PATH,
    };

  if (
    hasSession &&
    hintRole &&
    isProtectedPath(pathname) &&
    roleOfPath(pathname) !== hintRole
  )
    return { type: "redirect", path: POST_AUTH_PATH };

  return { type: "next" };
};

/** Bind-all addresses that must never appear in a redirect URL. */
const UNROUTABLE_HOSTNAMES: readonly string[] = ["0.0.0.0", "[::]"];

/** First value of a possibly comma-separated forwarded header, trimmed. */
const firstHeaderValue = (value: string | null): string | null => {
  const first = value?.split(",")[0]?.trim();
  return first ? first : null;
};

/** Parses an origin-like string; null when empty or invalid. */
const parseOrigin = (value: string | undefined | null): URL | null => {
  if (!value) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
};

/**
 * Origin used as the base for proxy redirects. Precedence:
 * 1. `x-forwarded-proto` + `x-forwarded-host`
 * 2. `host` header with the request's own protocol
 * 3. `BETTER_AUTH_URL` / `APP_BASE_URL`
 * A bind-all host (`0.0.0.0`, `[::]`) is replaced by the configured base URL
 * when one exists. Never logs the result.
 */
export const resolveRedirectOrigin = (request: NextRequest): string => {
  const configured =
    parseOrigin(process.env.BETTER_AUTH_URL) ??
    parseOrigin(process.env.APP_BASE_URL);

  const forwardedHost = firstHeaderValue(request.headers.get("x-forwarded-host"));
  const forwardedProto = firstHeaderValue(request.headers.get("x-forwarded-proto"));
  const hostHeader = firstHeaderValue(request.headers.get("host"));
  const requestProtocol = request.nextUrl.protocol.replace(/:$/, "");

  let candidate: URL | null = null;
  if (forwardedHost) {
    const proto =
      forwardedProto === "http" || forwardedProto === "https"
        ? forwardedProto
        : requestProtocol;
    candidate = parseOrigin(`${proto}://${forwardedHost}`);
  }
  if (!candidate && hostHeader)
    candidate = parseOrigin(`${requestProtocol}://${hostHeader}`);
  if (!candidate) candidate = configured;
  if (!candidate) candidate = parseOrigin(request.url);

  if (candidate && UNROUTABLE_HOSTNAMES.includes(candidate.hostname) && configured)
    candidate = configured;

  return candidate ? candidate.origin : new URL(request.url).origin;
};

export const proxy = (request: NextRequest): NextResponse => {
  const { pathname, searchParams } = request.nextUrl;
  // Optimistic check only: presence of the signed session cookie, no DB read.
  const hasSession = getSessionCookie(request) !== null;
  const hintRole = roleFromHint(request.cookies.get(ROLE_HINT_COOKIE)?.value);

  const method = request.method.toUpperCase();
  const isNavigation =
    (method === "GET" || method === "HEAD") &&
    !request.headers.has("next-action");

  const decision = decideProxyRoute(
    pathname,
    hasSession,
    hintRole,
    searchParams,
    isNavigation,
  );
  if (decision.type === "next") return NextResponse.next();

  const url = new URL(decision.path, resolveRedirectOrigin(request));
  for (const [key, value] of Object.entries(decision.search ?? {}))
    url.searchParams.set(key, value);
  return NextResponse.redirect(url);
};

/**
 * Limit the proxy to app routes: skip Next internals, the auth/billing/etc.
 * API handlers, and static assets.
 */
export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
