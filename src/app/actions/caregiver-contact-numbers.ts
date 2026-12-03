"use server";

/**
 * Caregiver_Contact_Number Server Actions.
 *
 * A Caregiver stores 1-5 phone numbers they can be reached on for escalation,
 * at most one marked primary. Every lookup is scoped to the CaregiverProfile
 * resolved from the session-supplied `caregiverUserId`, so a contact number
 * id belonging to another Caregiver is treated as not found.
 *
 * Every step that affects the cap, uniqueness or primary invariants runs in a
 * single `$transaction`, so a mid-sequence failure leaves the prior state
 * intact.
 *
 * Design decision: the first number a Caregiver saves becomes primary
 * automatically, so escalation has a target without an extra step.
 */

import { prisma } from "@/lib/prisma";
import { normalizeToE164, type DefaultRegion } from "@/lib/phone";
import { CAREGIVER_DASHBOARD_LIMITS } from "@/lib/constants";
import {
  syncCaregiverFamilyContact,
  type CaregiverFamilyContactClient,
} from "@/lib/caregiver-family-contact";

/** The reasons a contact-number action can fail, for typed caller handling. */
export type ContactNumberErrorCode =
  | "unauthorized"
  | "invalid_phone_number"
  | "label_too_long"
  | "limit_reached"
  | "duplicate_number"
  | "not_found";

/** Discriminated-union result returned by the contact-number actions. */
export type ContactNumberActionResult<T = undefined> =
  | ({ readonly ok: true } & (T extends undefined ? object : { readonly data: T }))
  | {
      readonly ok: false;
      readonly code: ContactNumberErrorCode;
      readonly message: string;
    };

/** Input to {@link saveCaregiverContactNumber}. */
export interface SaveContactNumberInput {
  readonly caregiverUserId: string;
  readonly phoneNumber: string;
  readonly label?: string;
}

/** Input to the set-primary and remove actions. */
export interface ContactNumberTargetInput {
  readonly caregiverUserId: string;
  readonly contactNumberId: string;
}

/** A stored Caregiver_Contact_Number as returned to callers. */
export interface CaregiverContactNumberView {
  readonly id: string;
  readonly e164Number: string;
  readonly label: string | null;
  readonly isPrimary: boolean;
  readonly createdAt: Date;
}

const defaultRegion = (): DefaultRegion =>
  (process.env.DEFAULT_PHONE_REGION as DefaultRegion | undefined) ?? "US";

const failure = (
  code: ContactNumberErrorCode,
  message: string,
): { ok: false; code: ContactNumberErrorCode; message: string } => ({
  ok: false,
  code,
  message,
});

const resolveCaregiverId = async (
  caregiverUserId: string,
): Promise<string | null> => {
  const caregiver = await prisma.caregiverProfile.findUnique({
    where: { userId: caregiverUserId },
    select: { id: true },
  });
  return caregiver?.id ?? null;
};

/** Sentinel thrown inside a transaction to roll back with a typed result. */
class ContactNumberRollback extends Error {
  constructor(readonly code: ContactNumberErrorCode) {
    super(code);
  }
}

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { code?: unknown }).code === "P2002";

/**
 * Adds the Caregiver's (new) primary number as a Family_Contact on every
 * Senior with an active Care_Link, inside the caller's transaction.
 */
const syncLinkedSeniors = async (
  tx: CaregiverFamilyContactClient,
  caregiverId: string,
): Promise<void> => {
  const links = await tx.careLink.findMany({
    where: { caregiverId, active: true },
    select: { seniorId: true },
  });
  for (const { seniorId } of links)
    await syncCaregiverFamilyContact(tx, { caregiverId, seniorId });
};

const unauthorized = () =>
  failure("unauthorized", "Account is not a caregiver.");

/**
 * Saves a contact number for the Caregiver. Normalizes to E.164, rejects a
 * label over 50 characters, a 6th number, and a duplicate. The first number
 * saved is marked primary.
 */
export const saveCaregiverContactNumber = async (
  input: SaveContactNumberInput,
): Promise<ContactNumberActionResult<{ id: string }>> => {
  const caregiverId = await resolveCaregiverId(input.caregiverUserId);
  if (!caregiverId) return unauthorized();

  const normalized = normalizeToE164(input.phoneNumber ?? "", defaultRegion());
  if (!normalized.ok)
    return failure(
      "invalid_phone_number",
      "The phone number must be a valid phone number.",
    );

  const trimmedLabel = (input.label ?? "").trim();
  if (trimmedLabel.length > CAREGIVER_DASHBOARD_LIMITS.contactLabelMaxLength)
    return failure(
      "label_too_long",
      `The label must be at most ${CAREGIVER_DASHBOARD_LIMITS.contactLabelMaxLength} characters.`,
    );
  const label = trimmedLabel === "" ? null : trimmedLabel;
  const e164Number = normalized.e164;

  try {
    const id = await prisma.$transaction(async (tx) => {
      const existing = await tx.caregiverContactNumber.findMany({
        where: { caregiverId },
        select: { e164Number: true },
      });
      if (existing.some((row) => row.e164Number === e164Number))
        throw new ContactNumberRollback("duplicate_number");
      if (existing.length >= CAREGIVER_DASHBOARD_LIMITS.maxContactNumbers)
        throw new ContactNumberRollback("limit_reached");

      const created = await tx.caregiverContactNumber.create({
        data: {
          caregiverId,
          e164Number,
          label,
          isPrimary: existing.length === 0,
        },
        select: { id: true },
      });
      // Only the first (primary) number matters; later numbers are not primary.
      if (existing.length === 0) await syncLinkedSeniors(tx, caregiverId);
      return created.id;
    });
    return { ok: true, data: { id } };
  } catch (error) {
    if (error instanceof ContactNumberRollback) {
      return error.code === "duplicate_number"
        ? failure("duplicate_number", "This number is already saved.")
        : failure(
            "limit_reached",
            `You can save at most ${CAREGIVER_DASHBOARD_LIMITS.maxContactNumbers} numbers.`,
          );
    }
    // A concurrent identical save can trip the unique constraint instead.
    if (isUniqueViolation(error))
      return failure("duplicate_number", "This number is already saved.");
    throw error;
  }
};

/**
 * Marks one of the Caregiver's numbers primary and clears the primary flag on
 * every other number the Caregiver owns.
 */
export const setPrimaryCaregiverContactNumber = async (
  input: ContactNumberTargetInput,
): Promise<ContactNumberActionResult> => {
  const caregiverId = await resolveCaregiverId(input.caregiverUserId);
  if (!caregiverId) return unauthorized();

  try {
    await prisma.$transaction(async (tx) => {
      const target = await tx.caregiverContactNumber.findFirst({
        where: { id: input.contactNumberId, caregiverId },
        select: { id: true },
      });
      if (!target) throw new ContactNumberRollback("not_found");

      await tx.caregiverContactNumber.updateMany({
        where: { caregiverId, id: { not: target.id }, isPrimary: true },
        data: { isPrimary: false },
      });
      await tx.caregiverContactNumber.update({
        where: { id: target.id },
        data: { isPrimary: true },
      });
      await syncLinkedSeniors(tx, caregiverId);
    });
    return { ok: true };
  } catch (error) {
    if (error instanceof ContactNumberRollback)
      return failure("not_found", "Contact number not found.");
    throw error;
  }
};

/**
 * Removes one of the Caregiver's numbers. When it was the primary, the oldest
 * remaining number (by `createdAt`) is promoted to primary.
 */
export const removeCaregiverContactNumber = async (
  input: ContactNumberTargetInput,
): Promise<ContactNumberActionResult> => {
  const caregiverId = await resolveCaregiverId(input.caregiverUserId);
  if (!caregiverId) return unauthorized();

  try {
    await prisma.$transaction(async (tx) => {
      const target = await tx.caregiverContactNumber.findFirst({
        where: { id: input.contactNumberId, caregiverId },
        select: { id: true, isPrimary: true },
      });
      if (!target) throw new ContactNumberRollback("not_found");

      await tx.caregiverContactNumber.delete({ where: { id: target.id } });

      if (target.isPrimary) {
        const oldest = await tx.caregiverContactNumber.findFirst({
          where: { caregiverId },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: { id: true },
        });
        if (oldest) {
          await tx.caregiverContactNumber.update({
            where: { id: oldest.id },
            data: { isPrimary: true },
          });
          await syncLinkedSeniors(tx, caregiverId);
        }
      }
    });
    return { ok: true };
  } catch (error) {
    if (error instanceof ContactNumberRollback)
      return failure("not_found", "Contact number not found.");
    throw error;
  }
};

/**
 * Lists the Caregiver's contact numbers, oldest first. Returns an empty list
 * when the account is not a Caregiver.
 */
export const listCaregiverContactNumbers = async (
  caregiverUserId: string,
): Promise<readonly CaregiverContactNumberView[]> => {
  const caregiverId = await resolveCaregiverId(caregiverUserId);
  if (!caregiverId) return [];

  return prisma.caregiverContactNumber.findMany({
    where: { caregiverId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      e164Number: true,
      label: true,
      isPrimary: true,
      createdAt: true,
    },
  });
};
