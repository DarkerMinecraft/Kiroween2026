"use server";

/**
 * Blocked_Number server actions.
 *
 * A Caregiver manages the numbers blocked for a linked Senior. Every mutation
 * is scoped by `assertCareLink`, so a Caregiver can only touch a Senior they
 * hold an active Care_Link to (Req 2.4). Validation runs before any write, so
 * a rejected request leaves existing state unchanged.
 *
 * - `addBlockedNumber` normalizes to E.164, rejects an invalid format, and
 *   keeps one record per `(seniorId, e164Number)` (Req 2.1, 2.2, 2.5).
 * - `removeBlockedNumber` deletes a record scoped to the Senior (Req 2.3).
 */

import { Prisma } from "@/generated/prisma/client";
import { assertCareLink, AuthorizationError } from "@/lib/authz";
import { normalizeToE164, type DefaultRegion } from "@/lib/phone";
import { prisma } from "@/lib/prisma";

const DEFAULT_REGION_FALLBACK: DefaultRegion = "US";

/** Prisma unique-constraint violation error code. */
const UNIQUE_CONSTRAINT_CODE = "P2002";

export type BlockedNumberField = "number" | "blockedNumberId" | "authorization";

export interface BlockedNumberSuccess {
  readonly ok: true;
}

export interface BlockedNumberFailure {
  readonly ok: false;
  readonly field: BlockedNumberField;
  readonly message: string;
}

export type BlockedNumberResult = BlockedNumberSuccess | BlockedNumberFailure;

export interface AddBlockedNumberInput {
  readonly caregiverUserId: string;
  readonly seniorId: string;
  readonly number: string;
}

export interface RemoveBlockedNumberInput {
  readonly caregiverUserId: string;
  readonly seniorId: string;
  readonly blockedNumberId: string;
}

const resolveDefaultRegion = (): DefaultRegion =>
  (process.env.DEFAULT_PHONE_REGION as DefaultRegion) || DEFAULT_REGION_FALLBACK;

const isUniqueConstraintError = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === UNIQUE_CONSTRAINT_CODE;

/** Returns an authorization failure, or null when the Care_Link is active. */
const checkCareLink = async (
  caregiverUserId: string,
  seniorId: string,
): Promise<BlockedNumberFailure | null> => {
  try {
    await assertCareLink(caregiverUserId, seniorId);
    return null;
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return {
        ok: false,
        field: "authorization",
        message: "You are not linked to that senior.",
      };
    }
    throw error;
  }
};

/** Blocks a number for a linked Senior. A duplicate leaves the record unchanged. */
export const addBlockedNumber = async (
  input: AddBlockedNumberInput,
): Promise<BlockedNumberResult> => {
  const { caregiverUserId, seniorId, number } = input;

  const denied = await checkCareLink(caregiverUserId, seniorId);
  if (denied) return denied;

  const normalized = normalizeToE164(number, resolveDefaultRegion());
  if (!normalized.ok) {
    return { ok: false, field: "number", message: "Enter a valid phone number." };
  }

  const existing = await prisma.blockedNumber.findUnique({
    where: {
      seniorId_e164Number: { seniorId, e164Number: normalized.e164 },
    },
    select: { id: true },
  });
  if (existing) {
    return { ok: false, field: "number", message: "That number is already blocked." };
  }

  try {
    await prisma.blockedNumber.create({
      data: { seniorId, e164Number: normalized.e164 },
    });
  } catch (error) {
    // A concurrent insert can race past the pre-check; the unique constraint
    // is the backstop.
    if (isUniqueConstraintError(error)) {
      return { ok: false, field: "number", message: "That number is already blocked." };
    }
    throw error;
  }

  return { ok: true };
};

/** Unblocks a number for a linked Senior. The delete is scoped to the Senior. */
export const removeBlockedNumber = async (
  input: RemoveBlockedNumberInput,
): Promise<BlockedNumberResult> => {
  const { caregiverUserId, seniorId, blockedNumberId } = input;

  const denied = await checkCareLink(caregiverUserId, seniorId);
  if (denied) return denied;

  const { count } = await prisma.blockedNumber.deleteMany({
    where: { id: blockedNumberId, seniorId },
  });

  if (count === 0) {
    return {
      ok: false,
      field: "blockedNumberId",
      message: "That blocked number could not be found.",
    };
  }

  return { ok: true };
};
