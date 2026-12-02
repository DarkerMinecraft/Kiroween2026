import { ROLES, type Role } from "@/lib/constants";
import { prisma } from "@/lib/prisma";

export type VerificationGateResult =
  | { status: "verified" }
  | { status: "unverified" }
  | { status: "exempt" }
  | { status: "error" };

/**
 * Decides whether an account may use its dashboard. Seniors are exempt and
 * never trigger a query. Caregivers and Partners need both `emailVerified` and
 * `phoneVerified`, read from the database on every call. Any failure (or a
 * missing user row) returns "error" so callers fail closed.
 */
export const checkVerificationGate = async (
  userId: string,
  role: Role,
): Promise<VerificationGateResult> => {
  if (role === ROLES.senior) return { status: "exempt" };

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { emailVerified: true, phoneVerified: true },
    });
    if (!user) return { status: "error" };
    return user.emailVerified && user.phoneVerified
      ? { status: "verified" }
      : { status: "unverified" };
  } catch {
    return { status: "error" };
  }
};
