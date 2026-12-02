import { headers } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { dashboardPathForRole } from "@/lib/role-routing";
import { clearRoleHint, getActualRole, writeRoleHint } from "@/lib/session-role";

/**
 * Post-auth resolver. Reads the session and the role from the database (never
 * the hint cookie), repairs the advisory hint, and redirects to the right
 * place. Route handlers can set cookies, which server components cannot.
 */
export const GET = async (request: NextRequest) => {
  const state = await getActualRole();

  const redirectTo = (path: string) =>
    NextResponse.redirect(new URL(path, request.url));

  if (state.status === "signed_out") {
    const response = redirectTo("/login?session=expired");
    clearRoleHint(response.cookies);
    return response;
  }

  if (state.status === "no_role") {
    await auth.api.signOut({ headers: await headers() });
    const response = redirectTo("/login?error=no_role");
    clearRoleHint(response.cookies);
    return response;
  }

  const response = redirectTo(dashboardPathForRole(state.role));
  writeRoleHint(response.cookies, state.role);
  return response;
};
