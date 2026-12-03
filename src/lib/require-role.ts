import { redirect } from "next/navigation";
import type { Role } from "@/lib/constants";
import { getActualRole } from "@/lib/session-role";
import { checkVerificationGate } from "@/lib/verification-gate";
import { GENERIC_FAILURE_MESSAGE } from "@/lib/action-messages";

export const GATE_ERROR_MESSAGE = GENERIC_FAILURE_MESSAGE;

/**
 * Dashboard guard. The role comes from the database, never the hint cookie.
 * Signed out goes to sign-in; a missing or different role goes to the
 * `/post-auth` resolver, which sends the user to their own dashboard.
 * Unverified Caregivers and Partners go to `/verify`. If the verification
 * check fails, access is denied (fail closed) by throwing, which the route's
 * error boundary renders.
 */
export const requireRole = async (
  required: Role,
): Promise<{ userId: string; role: Role }> => {
  const state = await getActualRole();

  if (state.status === "signed_out") redirect("/login?session=expired");
  if (state.status === "no_role" || state.role !== required) {
    redirect("/post-auth");
  }

  const gate = await checkVerificationGate(state.userId, state.role);
  if (gate.status === "unverified") redirect("/verify");
  if (gate.status === "error") throw new Error(GATE_ERROR_MESSAGE);

  return { userId: state.userId, role: state.role };
};

/**
 * Guard for pages open to any signed-in user with a role (e.g. `/settings`).
 * Signed out goes to sign-in and returns to `/settings`; no role goes to
 * `/post-auth`. No verification gate is applied.
 */
export const requireAnyRole = async (): Promise<{
  userId: string;
  role: Role;
}> => {
  const state = await getActualRole();

  if (state.status === "signed_out") redirect("/login?from=/settings");
  if (state.status === "no_role") redirect("/post-auth");

  return { userId: state.userId, role: state.role };
};
