"use server";

/**
 * Test-call Server Action (Req 4.4-4.7, 9.2).
 *
 * `sendTestCall` places one outbound call from the Senior's Protection_Number
 * to the Senior's Personal_Number so a Caregiver can confirm forwarding works.
 * Authorization comes first, then the Forwarding_Gate, then the per-Senior
 * 60-second cooldown. `lastTestCallAt` is written only after the provider call
 * succeeds, so a failed attempt never starts a cooldown.
 */

import { revalidatePath } from "next/cache";

import { assertCareLink, AuthorizationError } from "@/lib/authz";
import { CAREGIVER_DASHBOARD_LIMITS, PROVISIONING_STATES } from "@/lib/constants";
import { isWithinCooldown } from "@/lib/cooldown";
import {
  deriveUnmetConditions,
  type UnmetCondition,
} from "@/lib/dashboard/forwarding-conditions";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";
import { deriveSubscriptionState, isForwardingActive } from "@/lib/screening";
import { dialCall } from "@/lib/signalwire";
import { buildTestCallSwml } from "@/lib/swml";
import { dialStatusUrl } from "@/lib/telephony-urls";

/** Seconds the test call rings before giving up. */
const TEST_CALL_TIMEOUT_SECONDS = 30;

/** The reasons {@link sendTestCall} can fail. */
export type TestCallErrorCode =
  | "unauthorized"
  | "forwarding_inactive"
  | "no_protection_number"
  | "cooldown"
  | "provider_error";

/** Result of {@link sendTestCall}. */
export type TestCallResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: TestCallErrorCode;
      readonly message: string;
      /** Set when `code` is `forwarding_inactive`: the Forwarding_Gate conditions not met. */
      readonly unmetConditions?: readonly UnmetCondition[];
    };

/** Input for {@link sendTestCall}. */
export interface SendTestCallInput {
  /** The acting Caregiver's `User.id` (from the session, never the client). */
  readonly caregiverUserId: string;
  /** The target `SeniorProfile.id`. */
  readonly seniorId: string;
}

const failure = (
  code: TestCallErrorCode,
  message: string,
  unmetConditions?: readonly UnmetCondition[],
): TestCallResult =>
  unmetConditions
    ? { ok: false, code, message, unmetConditions }
    : { ok: false, code, message };

/** Places a test call to the Senior's Personal_Number from the Protection_Number. */
export const sendTestCall = async (input: SendTestCallInput): Promise<TestCallResult> => {
  const { caregiverUserId, seniorId } = input;

  try {
    await assertCareLink(caregiverUserId, seniorId);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return failure("unauthorized", "You are not linked to this senior.");
    }
    throw error;
  }

  const senior = await prisma.seniorProfile.findUnique({
    where: { id: seniorId },
    include: {
      protectionNumber: true,
      consent: true,
      subscription: true,
      partnerMembership: { include: { partner: { include: { subscription: true } } } },
    },
  });
  if (!senior) return failure("unauthorized", "You are not linked to this senior.");

  const hasValidConsent = senior.consent !== null && !senior.consent.withdrawn;
  const subscriptionState = deriveSubscriptionState(senior);
  if (!isForwardingActive({ hasValidConsent, subscriptionState })) {
    return failure(
      "forwarding_inactive",
      "Forwarding is not active yet.",
      deriveUnmetConditions(hasValidConsent, subscriptionState),
    );
  }

  const protection = senior.protectionNumber;
  const to = senior.personalNumber ?? protection?.personalNumber ?? null;
  if (!protection || protection.provisioningState !== PROVISIONING_STATES.active || !to) {
    return failure("no_protection_number", "This senior has no active protection number.");
  }

  if (
    isWithinCooldown(new Date(), senior.lastTestCallAt, CAREGIVER_DASHBOARD_LIMITS.testCooldownMs)
  ) {
    return failure("cooldown", "A test call was just sent. Please wait a minute and try again.");
  }

  try {
    await dialCall({
      from: protection.e164Number,
      to,
      swml: buildTestCallSwml(),
      statusUrl: dialStatusUrl(),
      statusEvents: ["ringing", "answered", "ended"],
      timeoutSeconds: TEST_CALL_TIMEOUT_SECONDS,
    });
  } catch (error) {
    logError("sendTestCall: provider call failed", error);
    return failure("provider_error", "The test call could not be placed. Please try again.");
  }

  await prisma.seniorProfile.update({
    where: { id: seniorId },
    data: { lastTestCallAt: new Date() },
  });

  revalidatePath("/caregiver");
  return { ok: true };
};
