"use server";

/**
 * Personal_Number Server Action.
 *
 * `savePersonalNumber` lets a linked Caregiver store or change a Senior's
 * Personal_Number. The value lives on `SeniorProfile.personalNumber`
 * independent of any Protection_Number (Req 2.1) and is mirrored onto an
 * existing ProtectionNumber in the same transaction (Req 2.3).
 */

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { assertCareLink, AuthorizationError } from "@/lib/authz";
import { normalizeToE164, type DefaultRegion } from "@/lib/phone";

/** The reasons {@link savePersonalNumber} can fail. */
export type PersonalNumberErrorCode = "unauthorized" | "invalid_personal_number";

/** Result of {@link savePersonalNumber}. */
export type PersonalNumberResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: PersonalNumberErrorCode;
      readonly message: string;
    };

/** Input for {@link savePersonalNumber}. */
export interface SavePersonalNumberInput {
  /** The acting Caregiver's `User.id` (from the session, never the client). */
  readonly caregiverUserId: string;
  /** The target `SeniorProfile.id`. */
  readonly seniorId: string;
  /** The raw Personal_Number as typed by the Caregiver. */
  readonly personalNumber: string;
}

const defaultRegion = (): DefaultRegion =>
  (process.env.DEFAULT_PHONE_REGION as DefaultRegion | undefined) ?? "US";

/**
 * Validates and stores a Senior's Personal_Number.
 *
 * Authorization comes first (Req 9.1, 9.2), then E.164 normalization (Req 2.2,
 * 2.4, 2.5). On success the Senior's number and any existing ProtectionNumber's
 * number are updated together in one transaction; on any failure nothing is
 * written.
 */
export const savePersonalNumber = async (
  input: SavePersonalNumberInput,
): Promise<PersonalNumberResult> => {
  const { caregiverUserId, seniorId, personalNumber } = input;

  try {
    await assertCareLink(caregiverUserId, seniorId);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return {
        ok: false,
        code: "unauthorized",
        message: "You are not linked to this senior.",
      };
    }
    throw error;
  }

  const normalized = normalizeToE164(personalNumber ?? "", defaultRegion());
  if (!normalized.ok) {
    return {
      ok: false,
      code: "invalid_personal_number",
      message: "The personal number must be a valid phone number.",
    };
  }

  // A forwarding target equal to the protection number would loop calls (Req 4.4, 4.5).
  const protection = await prisma.protectionNumber.findUnique({
    where: { seniorId },
    select: { e164Number: true },
  });
  if (protection && protection.e164Number === normalized.e164) {
    return {
      ok: false,
      code: "invalid_personal_number",
      message: "The personal number cannot be the protection number.",
    };
  }

  await prisma.$transaction(async (tx) => {
    await tx.seniorProfile.update({
      where: { id: seniorId },
      data: { personalNumber: normalized.e164 },
    });
    // Keep the forwarding copy in sync; a no-op when no number exists (Req 2.3).
    await tx.protectionNumber.updateMany({
      where: { seniorId, provisioningState: "active" },
      data: { personalNumber: normalized.e164 },
    });
  });

  revalidatePath("/caregiver");
  return { ok: true };
};
