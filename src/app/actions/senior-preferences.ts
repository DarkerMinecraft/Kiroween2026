"use server";

/**
 * Senior_Preferences server action (Req 10.4, 10.9, 10.10, 10.11).
 *
 * The Senior is resolved from the session user id only, never from a
 * client-supplied profile id, so one Senior can never write another's
 * preferences. Every supplied field is validated before any write; a rejected
 * value returns a typed failure naming the field and leaves stored values
 * untouched.
 */

import { revalidatePath } from "next/cache";

import {
  CAREGIVER_DASHBOARD_LIMITS,
  CONTRAST_MODES,
  TEXT_SIZES,
  type ContrastMode,
  type TextSize,
} from "@/lib/constants";
import { prisma } from "@/lib/prisma";

const SENIOR_DASHBOARD_PATH = "/senior";

/** Input to {@link saveSeniorPreferences}. Omitted fields keep their stored value. */
export interface SavePreferencesInput {
  /** The signed-in Senior's `User.id` (from the session). */
  readonly seniorUserId: string;
  readonly textSize?: TextSize;
  readonly contrastMode?: ContrastMode;
  /** At most 50 characters; an empty string clears the name. */
  readonly displayName?: string;
  readonly showKnownContacts?: boolean;
  readonly showRecentCalls?: boolean;
}

/** A Senior's display preferences as the dashboard renders them. */
export interface SeniorPreferencesView {
  readonly textSize: TextSize;
  readonly contrastMode: ContrastMode;
  readonly displayName: string | null;
  readonly showKnownContacts: boolean;
  readonly showRecentCalls: boolean;
}

/** Typed failure naming the offending field. */
export interface SavePreferencesFailure {
  readonly ok: false;
  readonly code: "unauthorized" | "invalid_value";
  readonly field: string;
  readonly message: string;
}

export interface SavePreferencesSuccess {
  readonly ok: true;
  readonly preferences: SeniorPreferencesView;
}

export type SavePreferencesResult = SavePreferencesSuccess | SavePreferencesFailure;

/** Values used when a Senior has no stored row (Req 10.11). */
const DEFAULT_SENIOR_PREFERENCES: SeniorPreferencesView = {
  textSize: TEXT_SIZES.large,
  contrastMode: CONTRAST_MODES.standard,
  displayName: null,
  showKnownContacts: true,
  showRecentCalls: true,
};

const invalid = (field: string, message: string): SavePreferencesFailure => ({
  ok: false,
  code: "invalid_value",
  field,
  message,
});

/**
 * Loads a Senior's preferences, returning the defaults when no row exists.
 * Pass the `SeniorProfile.id` already resolved server-side.
 */
export const loadSeniorPreferences = async (
  seniorProfileId: string,
): Promise<SeniorPreferencesView> => {
  const row = await prisma.seniorPreferences.findUnique({
    where: { seniorId: seniorProfileId },
  });
  if (!row) return DEFAULT_SENIOR_PREFERENCES;

  return {
    textSize: row.textSize as TextSize,
    contrastMode: row.contrastMode as ContrastMode,
    displayName: row.displayName,
    showKnownContacts: row.showKnownContacts,
    showRecentCalls: row.showRecentCalls,
  };
};

/**
 * Validates and upserts the signed-in Senior's preferences. Only the fields
 * present in the input are changed.
 */
export const saveSeniorPreferences = async (
  input: SavePreferencesInput,
): Promise<SavePreferencesResult> => {
  const seniorUserId = input.seniorUserId?.trim();
  if (!seniorUserId) {
    return {
      ok: false,
      code: "unauthorized",
      field: "seniorUserId",
      message: "You must be signed in as a Senior to save preferences.",
    };
  }

  if (
    input.textSize !== undefined &&
    !(Object.values(TEXT_SIZES) as readonly string[]).includes(input.textSize)
  ) {
    return invalid("textSize", "Text size must be normal, large or extra large.");
  }

  if (
    input.contrastMode !== undefined &&
    !(Object.values(CONTRAST_MODES) as readonly string[]).includes(
      input.contrastMode,
    )
  ) {
    return invalid("contrastMode", "Contrast mode must be standard or high.");
  }

  let displayName: string | null | undefined;
  if (input.displayName !== undefined) {
    if (typeof input.displayName !== "string") {
      return invalid("displayName", "Display name must be text.");
    }
    const trimmed = input.displayName.trim();
    if (trimmed.length > CAREGIVER_DASHBOARD_LIMITS.displayNameMaxLength) {
      return invalid(
        "displayName",
        `Display name must be at most ${CAREGIVER_DASHBOARD_LIMITS.displayNameMaxLength} characters.`,
      );
    }
    displayName = trimmed === "" ? null : trimmed;
  }

  for (const field of ["showKnownContacts", "showRecentCalls"] as const) {
    const value = input[field];
    if (value !== undefined && typeof value !== "boolean") {
      return invalid(field, "This setting must be on or off.");
    }
  }

  const senior = await prisma.seniorProfile.findUnique({
    where: { userId: seniorUserId },
    select: { id: true },
  });
  if (!senior) {
    return {
      ok: false,
      code: "unauthorized",
      field: "seniorUserId",
      message: "No Senior profile exists for the signed-in user.",
    };
  }

  const changes = {
    ...(input.textSize !== undefined && { textSize: input.textSize }),
    ...(input.contrastMode !== undefined && { contrastMode: input.contrastMode }),
    ...(displayName !== undefined && { displayName }),
    ...(input.showKnownContacts !== undefined && {
      showKnownContacts: input.showKnownContacts,
    }),
    ...(input.showRecentCalls !== undefined && {
      showRecentCalls: input.showRecentCalls,
    }),
  };

  const row = await prisma.seniorPreferences.upsert({
    where: { seniorId: senior.id },
    create: { seniorId: senior.id, ...changes },
    update: changes,
  });

  revalidatePath(SENIOR_DASHBOARD_PATH);

  return {
    ok: true,
    preferences: {
      textSize: row.textSize as TextSize,
      contrastMode: row.contrastMode as ContrastMode,
      displayName: row.displayName,
      showKnownContacts: row.showKnownContacts,
      showRecentCalls: row.showRecentCalls,
    },
  };
};
