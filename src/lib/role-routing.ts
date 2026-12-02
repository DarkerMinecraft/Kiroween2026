/**
 * Shared role → dashboard routing used by the Edge proxy, the post-auth server
 * action, and the marketing home page.
 *
 * The Edge proxy (`src/proxy.ts`) cannot read the database, so it relies on a
 * small, optimistic *role hint* cookie to route a signed-in visitor straight to
 * their dashboard without the extra `/caregiver` bounce. This module is the
 * single place that defines the cookie name, the role → path map, and the
 * default fallback, so the Edge proxy and the Node-side code that writes the
 * cookie never drift apart.
 *
 * SECURITY: the hint cookie is advisory only. It is used purely to pick which
 * dashboard to redirect to; it never grants access. Every dashboard RSC and
 * server action still calls `getSession` + `resolveRole` server-side, so a
 * spoofed or stale hint at worst sends the user to a dashboard that then
 * re-checks and redirects them. This matches the proxy's existing optimistic
 * posture (it already trusts mere cookie *presence* for routing).
 *
 * This file imports nothing from Prisma or Node APIs so it stays safe to import
 * from the Edge runtime.
 */

import { ROLES, type Role } from "@/lib/constants";

/**
 * Name of the optimistic role hint cookie. Read by the Edge proxy and written
 * by the client after a successful sign-in / sign-up.
 */
export const ROLE_HINT_COOKIE = "scs_role";

/** Dashboard path for a resolved {@link Role}. */
const DASHBOARD_PATH_BY_ROLE: Record<Role, string> = {
  [ROLES.caregiver]: "/caregiver",
  [ROLES.senior]: "/senior",
  [ROLES.partner]: "/partner",
};

/**
 * Where a signed-in visitor with no resolvable role is sent. The `/post-auth`
 * route resolves the actual role from the database, so no role is guessed.
 */
export const POST_AUTH_FALLBACK_PATH = "/post-auth";

/**
 * Maps a role string (e.g. from the hint cookie or `resolveRole`) to its
 * dashboard path. An unknown, missing, or not-yet-provisioned role resolves to
 * {@link POST_AUTH_FALLBACK_PATH} instead of silently picking a dashboard.
 */
export const dashboardPathForRole = (role: string | null | undefined): string =>
  DASHBOARD_PATH_BY_ROLE[roleFromHint(role) as Role] ?? POST_AUTH_FALLBACK_PATH;

const ROLE_VALUES: readonly string[] = Object.values(ROLES);

/**
 * Parses the advisory hint cookie value into a {@link Role}. Returns `null`
 * for anything that is not exactly a valid role (missing, empty, forged, or
 * inherited property names such as `constructor`). Callers must not fall back
 * to a default dashboard for `null`.
 */
export const roleFromHint = (value: string | null | undefined): Role | null =>
  typeof value === "string" && ROLE_VALUES.includes(value)
    ? (value as Role)
    : null;

/**
 * Returns the role whose dashboard owns `path` (the dashboard root or any
 * sub-path), or `null` for every other path. `/caregiver-x` does not match.
 */
export const roleOfPath = (path: string): Role | null => {
  const pathname = path.split(/[?#]/, 1)[0];
  for (const role of Object.values(ROLES)) {
    const base = DASHBOARD_PATH_BY_ROLE[role];
    if (pathname === base || pathname.startsWith(`${base}/`)) return role;
  }
  return null;
};
