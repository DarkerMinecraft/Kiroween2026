/**
 * Schedules automatic Protection_Number provisioning after the response is sent.
 *
 * This lives outside `src/app/actions/provisioning.ts` because that file is a
 * "use server" module, where every export must be an async Server Action. This
 * helper is a synchronous, server-internal function that must not become a
 * client-callable endpoint.
 */

import { after } from "next/server";
import { provisionProtectionNumber } from "@/app/actions/provisioning";

/** Parameters for {@link scheduleAutomaticProvisioning}. */
export interface ScheduleAutomaticProvisioningParams {
  readonly caregiverUserId: string;
  readonly seniorId: string;
}

/**
 * Runs `provisionProtectionNumber` inside `after()` so the caller's response
 * does not wait on SignalWire (Req 1.1, 1.3). `provisionProtectionNumber`
 * already records `failed` and returns a result for a TelephonyError; any
 * exception that still escapes is swallowed, since nothing is left to report to.
 */
export const scheduleAutomaticProvisioning = (
  params: ScheduleAutomaticProvisioningParams,
): void => {
  const { caregiverUserId, seniorId } = params;
  after(async () => {
    try {
      await provisionProtectionNumber({ caregiverUserId, seniorId });
    } catch (error) {
      console.error("Automatic provisioning failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  });
};
