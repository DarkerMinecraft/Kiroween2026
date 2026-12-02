import { redirect } from "next/navigation";
import type { Role } from "@/lib/constants";
import { getActualRole } from "@/lib/session-role";

/**
 * Dashboard guard. The role comes from the database, never the hint cookie.
 * Signed out goes to sign-in; a missing or different role goes to the
 * `/post-auth` resolver, which sends the user to their own dashboard.
 */
export const requireRole = async (
  required: Role,
): Promise<{ userId: string; role: Role }> => {
  const state = await getActualRole();

  if (state.status === "signed_out") redirect("/login?session=expired");
  if (state.status === "no_role" || state.role !== required) {
    redirect("/post-auth");
  }

  return { userId: state.userId, role: state.role };
};
