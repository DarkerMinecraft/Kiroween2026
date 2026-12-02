"use server";

/**
 * Test-alert Server Action (Req 7.6, 7.7, 9.2).
 *
 * `sendTestAlert` calls the Senior's Escalation_Target from the Senior's
 * Protection_Number with a short test message that never offers to join a call.
 * Authorization comes first, then the per-Senior 60-second cooldown.
 * `lastTestAlertAt` is written only after the provider call succeeds.
 */

import { revalidatePath } from "next/cache";

import { assertCareLink, AuthorizationError } from "@/lib/authz";
import { CAREGIVER_DASHBOARD_LIMITS, PROVISIONING_STATES } from "@/lib/constants";
import { isWithinCooldown } from "@/lib/cooldown";
import { loadEscalationTarget } from "@/lib/escalation";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";
import { dialCall } from "@/lib/signalwire";
import { buildTestAlertSwml } from "@/lib/swml";
import { dialStatusUrl } from "@/lib/telephony-urls";

/** Seconds the test alert rings before giving up. */
const TEST_ALERT_TIMEOUT_SECONDS = 30;

/** The reasons {@link sendTestAlert} can fail. */
export type TestAlertErrorCode =
  | "unauthorized"
  | "no_escalation_target"
  | "no_protection_number"
  | "cooldown"
  | "provider_error";

/** Result of {@link sendTestAlert}. */
export type TestAlertResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: TestAlertErrorCode;
      readonly message: string;
    };

/** Input for {@link sendTestAlert}. */
export interface SendTestAlertInput {
  /** The acting Caregiver's `User.id` (from the session, never the client). */
  readonly caregiverUserId: string;
  /** The target `SeniorProfile.id`. */
  readonly seniorId: string;
}

const failure = (code: TestAlertErrorCode, message: string): TestAlertResult => ({
  ok: false,
  code,
  message,
});

/** Places a test alert call to the Senior's Escalation_Target. */
export const sendTestAlert = async (input: SendTestAlertInput): Promise<TestAlertResult> => {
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
    select: { lastTestAlertAt: true, protectionNumber: true },
  });
  if (!senior) return failure("unauthorized", "You are not linked to this senior.");

  const protection = senior.protectionNumber;
  if (!protection || protection.provisioningState !== PROVISIONING_STATES.active) {
    return failure("no_protection_number", "This senior has no active protection number.");
  }

  const target = await loadEscalationTarget(seniorId);
  if (!target) {
    return failure(
      "no_escalation_target",
      "No family contact or caregiver number is saved to receive alerts.",
    );
  }

  if (
    isWithinCooldown(new Date(), senior.lastTestAlertAt, CAREGIVER_DASHBOARD_LIMITS.testCooldownMs)
  ) {
    return failure("cooldown", "A test alert was just sent. Please wait a minute and try again.");
  }

  try {
    await dialCall({
      from: protection.e164Number,
      to: target,
      swml: buildTestAlertSwml(),
      statusUrl: dialStatusUrl(),
      statusEvents: ["ringing", "answered", "ended"],
      timeoutSeconds: TEST_ALERT_TIMEOUT_SECONDS,
    });
  } catch (error) {
    logError("sendTestAlert: provider call failed", error);
    return failure("provider_error", "The test alert could not be placed. Please try again.");
  }

  await prisma.seniorProfile.update({
    where: { id: seniorId },
    data: { lastTestAlertAt: new Date() },
  });

  revalidatePath("/caregiver");
  return { ok: true };
};
