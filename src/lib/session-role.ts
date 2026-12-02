import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { resolveRole } from "@/lib/authz";
import type { Role } from "@/lib/constants";
import { ROLE_HINT_COOKIE } from "@/lib/role-routing";

/**
 * Server-side view of who the caller is. The role comes only from the
 * database (`resolveRole`); the `scs_role` hint cookie is never read here.
 */
export type ActualRole =
  | { status: "signed_out" }
  | { status: "no_role"; userId: string }
  | { status: "ok"; userId: string; role: Role };

/** Minimal cookie-store surface shared by `cookies()` and route responses. */
export interface RoleHintCookieStore {
  set: (name: string, value: string, options?: Record<string, unknown>) => unknown;
  delete: (name: string) => unknown;
}

const HINT_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export const getActualRole = async (): Promise<ActualRole> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return { status: "signed_out" };

  const role = await resolveRole(session.user.id);
  if (!role) return { status: "no_role", userId: session.user.id };

  return { status: "ok", userId: session.user.id, role };
};

/** Writes the advisory hint. Never used for authorization. */
export const writeRoleHint = (
  cookieStore: RoleHintCookieStore,
  role: Role,
): void => {
  cookieStore.set(ROLE_HINT_COOKIE, role, {
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: HINT_MAX_AGE_SECONDS,
  });
};

export const clearRoleHint = (cookieStore: RoleHintCookieStore): void => {
  cookieStore.delete(ROLE_HINT_COOKIE);
};
