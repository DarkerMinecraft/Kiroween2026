"use server";

/**
 * Senior self-service Server Actions for the Senior_Dashboard
 * (Req 10.4, 10.9, 10.12, 10.13).
 *
 * Every action resolves the Senior from the Better Auth session on the server.
 * No client-supplied user id or SeniorProfile id is ever trusted, so a Senior
 * can only act on their own account. The Caregiver-facing actions in
 * `blocked-numbers.ts` require a Care_Link, which a Senior does not have to
 * themselves, so the blocked-number actions here apply the same validation
 * (E.164 normalization with `DEFAULT_PHONE_REGION`, one record per
 * `(seniorId, e164Number)`) and the same storage, scoped to the session Senior.
 */

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { Prisma } from "@/generated/prisma/client";
import {
  saveSeniorPreferences,
  type SavePreferencesResult,
} from "@/app/actions/senior-preferences";
import { auth } from "@/lib/auth";
import {
  CAREGIVER_DASHBOARD_LIMITS,
  PROVISIONING_STATES,
  type ContrastMode,
  type TextSize,
} from "@/lib/constants";
import { isWithinCooldown } from "@/lib/cooldown";
import { loadEscalationTarget } from "@/lib/escalation";
import { logError } from "@/lib/log-redaction";
import { normalizeToE164, type DefaultRegion } from "@/lib/phone";
import { prisma } from "@/lib/prisma";
import { dialCall } from "@/lib/signalwire";
import { dialStatusUrl } from "@/lib/telephony-urls";
import { createPhoneVerificationForUser } from "@/lib/verification-service";

const SENIOR_DASHBOARD_PATH = "/senior";
const DEFAULT_REGION_FALLBACK: DefaultRegion = "US";
const UNIQUE_CONSTRAINT_CODE = "P2002";
/** Seconds the call to the caregiver rings before giving up. */
const CALL_CAREGIVER_TIMEOUT_SECONDS = 45;

/** Spoken to the Escalation_Target when the Senior asks for a call. */
const CALL_MY_CAREGIVER_MESSAGE =
  "Someone you look after has asked you to call them. Please phone them back as soon as you can.";

const resolveDefaultRegion = (): DefaultRegion =>
  (process.env.DEFAULT_PHONE_REGION as DefaultRegion) || DEFAULT_REGION_FALLBACK;

/** The signed-in Senior's profile id, or null when the session is not a Senior. */
const resolveSessionSeniorId = async (): Promise<string | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const senior = await prisma.seniorProfile.findUnique({
    where: { userId: session.user.id },
    select: { id: true },
  });
  return senior?.id ?? null;
};

const UNAUTHORIZED_MESSAGE = "Please sign in as a senior to do this.";

/** Result of the blocked-number actions. */
export type SeniorBlockedNumberResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

/** Input to {@link saveMyPreferences}; the Senior is taken from the session. */
export interface SaveMyPreferencesInput {
  readonly textSize?: TextSize;
  readonly contrastMode?: ContrastMode;
  readonly displayName?: string;
  readonly showKnownContacts?: boolean;
  readonly showRecentCalls?: boolean;
}

/** Saves the signed-in Senior's preferences (Req 10.9). */
export const saveMyPreferences = async (
  input: SaveMyPreferencesInput,
): Promise<SavePreferencesResult> => {
  const session = await auth.api.getSession({ headers: await headers() });
  return saveSeniorPreferences({ ...input, seniorUserId: session?.user.id ?? "" });
};

/** Blocks a number for the signed-in Senior (Req 10.12). */
export const addMyBlockedNumber = async (
  number: string,
): Promise<SeniorBlockedNumberResult> => {
  const seniorId = await resolveSessionSeniorId();
  if (!seniorId) return { ok: false, message: UNAUTHORIZED_MESSAGE };

  const normalized = normalizeToE164(String(number ?? ""), resolveDefaultRegion());
  if (!normalized.ok) return { ok: false, message: "Enter a valid phone number." };

  const existing = await prisma.blockedNumber.findUnique({
    where: { seniorId_e164Number: { seniorId, e164Number: normalized.e164 } },
    select: { id: true },
  });
  if (existing) return { ok: false, message: "That number is already blocked." };

  try {
    await prisma.blockedNumber.create({
      data: { seniorId, e164Number: normalized.e164 },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === UNIQUE_CONSTRAINT_CODE
    ) {
      return { ok: false, message: "That number is already blocked." };
    }
    throw error;
  }

  revalidatePath(SENIOR_DASHBOARD_PATH);
  return { ok: true };
};

/** Unblocks a number for the signed-in Senior; the delete is scoped to them (Req 10.12). */
export const removeMyBlockedNumber = async (
  blockedNumberId: string,
): Promise<SeniorBlockedNumberResult> => {
  const seniorId = await resolveSessionSeniorId();
  if (!seniorId) return { ok: false, message: UNAUTHORIZED_MESSAGE };

  const { count } = await prisma.blockedNumber.deleteMany({
    where: { id: String(blockedNumberId ?? ""), seniorId },
  });
  if (count === 0) {
    return { ok: false, message: "That blocked number could not be found." };
  }

  revalidatePath(SENIOR_DASHBOARD_PATH);
  return { ok: true };
};

/** Result of {@link changeMyPhoneNumber}. */
export type ChangeMyPhoneResult =
  | { readonly ok: true; readonly codeSent: boolean }
  | { readonly ok: false; readonly message: string };

/**
 * Lets the signed-in Senior choose their own phone number. It replaces the
 * Personal_Number (where protected calls are forwarded) and the verification
 * phone together, marks the phone unverified, and texts a code to the new
 * number. The Senior comes from the session only.
 */
export const changeMyPhoneNumber = async (
  number: string,
): Promise<ChangeMyPhoneResult> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return { ok: false, message: UNAUTHORIZED_MESSAGE };
  const senior = await prisma.seniorProfile.findUnique({
    where: { userId: session.user.id },
    select: { id: true, protectionNumber: { select: { e164Number: true } } },
  });
  if (!senior) return { ok: false, message: UNAUTHORIZED_MESSAGE };

  const normalized = normalizeToE164(String(number ?? ""), resolveDefaultRegion());
  if (!normalized.ok) return { ok: false, message: "Enter a valid phone number." };

  // Forwarding to the protection number would loop calls.
  if (senior.protectionNumber?.e164Number === normalized.e164)
    return { ok: false, message: "That is your protection number. Enter your own phone." };

  const taken = await prisma.user.findFirst({
    where: {
      verificationPhoneNumber: normalized.e164,
      phoneVerified: true,
      id: { not: session.user.id },
    },
    select: { id: true },
  });
  if (taken) return { ok: false, message: "This phone number is already registered." };

  await prisma.$transaction(async (tx) => {
    await tx.seniorProfile.update({
      where: { id: senior.id },
      data: { personalNumber: normalized.e164 },
    });
    await tx.protectionNumber.updateMany({
      where: { seniorId: senior.id, provisioningState: PROVISIONING_STATES.active },
      data: { personalNumber: normalized.e164 },
    });
    await tx.user.update({
      where: { id: session.user.id },
      data: { verificationPhoneNumber: normalized.e164, phoneVerified: false },
    });
  });

  const sent = await createPhoneVerificationForUser(session.user.id, normalized.e164);
  revalidatePath(SENIOR_DASHBOARD_PATH);
  return { ok: true, codeSent: sent.ok && !sent.pending };
};

/** The reasons {@link callMyCaregiver} can fail. */
export type CallMyCaregiverErrorCode =
  | "unauthorized"
  | "no_escalation_target"
  | "no_protection_number"
  | "cooldown"
  | "provider_error";

export type CallMyCaregiverResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: CallMyCaregiverErrorCode;
      readonly message: string;
    };

const callFailure = (
  code: CallMyCaregiverErrorCode,
  message: string,
): CallMyCaregiverResult => ({ ok: false, code, message });

/**
 * Dials the signed-in Senior's Escalation_Target from the Senior's
 * Protection_Number (Req 10.13). The Senior comes from the session only. A
 * 60-second cooldown shares the Senior's `lastTestAlertAt` column (both are
 * alerts to the Escalation_Target) and is written only after the provider call
 * succeeds, so a failed attempt never starts a cooldown.
 */
export const callMyCaregiver = async (): Promise<CallMyCaregiverResult> => {
  const seniorId = await resolveSessionSeniorId();
  if (!seniorId) return callFailure("unauthorized", UNAUTHORIZED_MESSAGE);

  const senior = await prisma.seniorProfile.findUnique({
    where: { id: seniorId },
    select: { lastTestAlertAt: true, protectionNumber: true },
  });
  if (!senior) return callFailure("unauthorized", UNAUTHORIZED_MESSAGE);

  const protection = senior.protectionNumber;
  if (!protection || protection.provisioningState !== PROVISIONING_STATES.active) {
    return callFailure("no_protection_number", "Your protection number is not ready yet.");
  }

  const target = await loadEscalationTarget(seniorId);
  if (!target) {
    return callFailure("no_escalation_target", "No caregiver number is saved yet.");
  }

  if (
    isWithinCooldown(new Date(), senior.lastTestAlertAt, CAREGIVER_DASHBOARD_LIMITS.testCooldownMs)
  ) {
    return callFailure("cooldown", "You just asked for a call. Please wait a minute and try again.");
  }

  try {
    await dialCall({
      from: protection.e164Number,
      to: target,
      swml: {
        version: "1.0.0",
        sections: {
          main: [
            { answer: {} },
            { play: { url: `say:${CALL_MY_CAREGIVER_MESSAGE}` } },
            { hangup: {} },
          ],
        },
      },
      statusUrl: dialStatusUrl(),
      statusEvents: ["ringing", "answered", "ended"],
      timeoutSeconds: CALL_CAREGIVER_TIMEOUT_SECONDS,
    });
  } catch (error) {
    logError("callMyCaregiver: provider call failed", error);
    return callFailure("provider_error", "The call could not be placed. Please try again.");
  }

  await prisma.seniorProfile.update({
    where: { id: seniorId },
    data: { lastTestAlertAt: new Date() },
  });

  return { ok: true };
};
