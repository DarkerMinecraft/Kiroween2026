"use server";

/**
 * Care-link management server actions (Req 2.1, 2.2, 2.3, 2.6).
 *
 * This file owns the Caregiver↔Senior association layer that task 11.1
 * deliberately left out of `./auth`:
 *
 * - `createSeniorProfile` is the caregiver-initiated flow that both creates the
 *   Senior account (delegated to the auth action, imported here as
 *   `createSeniorAccount` to avoid a name clash) AND attaches an active
 *   Care_Link, enforcing the 1–50 active-link cap (Req 2.1, 2.2, 2.3).
 * - `removeCareLink` marks a Care_Link inactive to revoke the Caregiver's
 *   access to that Senior's protection settings (Req 2.6).
 *
 * The 1–50 cap and the link write run in the same `$transaction`, so an
 * over-cap request mutates nothing (Req 2.3): the transaction re-counts active
 * links at commit time and throws before the `CareLink` insert, rolling back.
 * The pre-count before Senior creation keeps an already-full Caregiver from
 * ever creating an orphan Senior account.
 */

import { createSeniorProfile as createSeniorAccount } from "@/app/actions/auth";
import { prisma } from "@/lib/prisma";
import { normalizeToE164, type DefaultRegion } from "@/lib/phone";

const defaultRegion = (): DefaultRegion =>
  (process.env.DEFAULT_PHONE_REGION as DefaultRegion | undefined) ?? "US";

/** Maximum number of active Care_Links one Caregiver may hold (Req 2.2, 2.3). */
const MAX_ACTIVE_CARE_LINKS = 50;

/**
 * A typed result for care-link actions that return no payload. A failure names
 * the offending `field` (matching the convention of `./auth`'s `ActionResult`)
 * and guarantees no partial write occurred.
 */
export type ActionResult =
  | { ok: true }
  | { ok: false; field: string; message: string };

/**
 * The result of {@link createSeniorProfile}: the new SeniorProfile id on
 * success so the caller can chain provisioning/consent steps.
 */
export type CreateSeniorProfileResult =
  | { ok: true; seniorId: string }
  | { ok: false; field: string; message: string };

/** Input to the caregiver-initiated Senior creation + linking flow. */
export interface CreateSeniorProfileInput {
  readonly caregiverUserId: string;
  /** Optional when `username` is given. */
  readonly email?: string;
  /** Optional when `email` is given. */
  readonly username?: string;
  readonly password: string;
  readonly name: string;
  /** The Senior's Personal_Number as typed; stored in E.164 form (Req 1.2). */
  readonly personalNumber: string;
}

/** Input to {@link removeCareLink}. */
export interface RemoveCareLinkInput {
  readonly caregiverUserId: string;
  /** The SeniorProfile id whose Care_Link should be revoked. */
  readonly seniorId: string;
}

/**
 * Resolves the CaregiverProfile id for an account, or `null` when the account
 * holds no Caregiver role.
 */
const resolveCaregiverId = async (
  caregiverUserId: string,
): Promise<string | null> => {
  const caregiver = await prisma.caregiverProfile.findUnique({
    where: { userId: caregiverUserId },
    select: { id: true },
  });
  return caregiver?.id ?? null;
};

/**
 * Creates a Senior account on behalf of a Caregiver and links the two with an
 * active Care_Link (Req 2.1).
 *
 * The 1–50 active-link cap (Req 2.2, 2.3) is enforced twice for correctness and
 * to avoid orphaned accounts:
 *
 * 1. A pre-check counts the Caregiver's active links before any write; an
 *    already-full Caregiver is rejected before a Senior account is created, so
 *    an over-cap request never provisions an account.
 * 2. The Care_Link insert runs inside a `$transaction` that re-counts active
 *    links and throws before inserting when the count is at the cap, so a race
 *    that would push the Caregiver over 50 rolls back with no mutation.
 *
 * When the cap pre-check passes but the transactional link write still fails
 * the cap (the race path), the just-created Senior account is removed so no
 * partial state survives.
 */
export const createSeniorProfile = async (
  input: CreateSeniorProfileInput,
): Promise<CreateSeniorProfileResult> => {
  const caregiverId = await resolveCaregiverId(input.caregiverUserId);
  if (!caregiverId)
    return {
      ok: false,
      field: "caregiverUserId",
      message: "Account is not a caregiver",
    };

  // Reject an unusable Personal_Number before any write (Req 1.4).
  const normalized = normalizeToE164(input.personalNumber ?? "", defaultRegion());
  if (!normalized.ok)
    return {
      ok: false,
      field: "personalNumber",
      message: "The personal number must be a valid phone number.",
    };

  // Pre-check the cap before creating any account so a full Caregiver never
  // produces an orphan Senior (Req 2.3: existing links retained, no mutation).
  const activeBefore = await prisma.careLink.count({
    where: { caregiverId, active: true },
  });
  if (activeBefore >= MAX_ACTIVE_CARE_LINKS)
    return {
      ok: false,
      field: "caregiverUserId",
      message: "Maximum linked seniors reached",
    };

  // Delegate: the profile, Personal_Number and Care_Link are written in one
  // transaction (with the cap re-checked inside it), and the just-created
  // account is removed if that transaction fails, so nothing partial survives
  // (Req 1.7). A duplicate email surfaces as `field: "email"` (Req 1.5).
  const account = await createSeniorAccount({
    email: input.email,
    username: input.username,
    password: input.password,
    name: input.name,
    personalNumber: normalized.e164,
    careLink: { caregiverId, maxActiveLinks: MAX_ACTIVE_CARE_LINKS },
  });
  if (!account.ok) return account;

  return { ok: true, seniorId: account.profileId };
};

/**
 * Revokes a Caregiver's access to a Senior by marking their Care_Link inactive
 * (Req 2.6). Inactive links fail `assertCareLink`, so subsequent reads/writes
 * for that Senior are denied. Returns a typed failure when the account is not a
 * Caregiver or no link exists between the two.
 */
export const removeCareLink = async (
  input: RemoveCareLinkInput,
): Promise<ActionResult> => {
  const caregiverId = await resolveCaregiverId(input.caregiverUserId);
  if (!caregiverId)
    return {
      ok: false,
      field: "caregiverUserId",
      message: "Account is not a caregiver",
    };

  const link = await prisma.careLink.findUnique({
    where: {
      caregiverId_seniorId: { caregiverId, seniorId: input.seniorId },
    },
    select: { id: true },
  });

  if (!link)
    return {
      ok: false,
      field: "seniorId",
      message: "No care-link exists for this senior",
    };

  await prisma.careLink.update({
    where: { id: link.id },
    data: { active: false },
  });

  return { ok: true };
};
