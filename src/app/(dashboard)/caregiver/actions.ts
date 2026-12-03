"use server";

/**
 * Caregiver_Dashboard Known_Contact actions (Req 9.5, 9.6, 9.7).
 *
 * Thin revalidating wrappers around the shared
 * {@link addKnownContact} / {@link removeKnownContact} Server Actions in
 * `src/app/actions/known-contacts.ts`. The shared actions own all validation,
 * Care_Link scoping, and persistence and stay free of routing concerns; these
 * wrappers add the dashboard-specific `revalidatePath` so the server
 * re-renders the updated Known_Contacts list after a successful mutation.
 *
 * On failure the wrapped action returns its typed failure result unchanged and
 * no revalidation occurs, so the prior list stays on screen (Req 9.7). Exports
 * are arrow-function consts with named exports (workspace Next.js rules).
 */

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { AuthorizationError, assertCareLink } from "@/lib/authz";
import { prisma } from "@/lib/prisma";
import { PROVISIONING_STATES, isProvisioningStale, type ProvisioningState } from "@/lib/constants";
import { assignSeatToSenior, findAvailableSeatId } from "@/lib/billing-seats";
import { startFamilyCheckout } from "@/lib/checkout";
import { scheduleAutomaticProvisioning } from "@/lib/schedule-provisioning";
import { createSeniorProfile as createSeniorProfileAction, removeCareLink as removeCareLinkAction } from "@/app/actions/care-links";
import { savePersonalNumber as savePersonalNumberAction } from "@/app/actions/personal-number";
import { provisionProtectionNumber as provisionAction, releaseProtectionNumber as releaseAction } from "@/app/actions/provisioning";
import { sendTestCall as sendTestCallAction } from "@/app/actions/test-call";
import { sendTestAlert as sendTestAlertAction } from "@/app/actions/test-alert";
import { submitConsent as submitConsentAction, withdrawConsent as withdrawConsentAction } from "@/app/actions/consent";
import { subscribeFamilyPlan as subscribeAction, cancelFamilyPlan as cancelAction } from "@/app/actions/family-billing";
import {
  saveCaregiverContactNumber as saveContactNumberAction,
  setPrimaryCaregiverContactNumber as setPrimaryContactNumberAction,
  removeCaregiverContactNumber as removeContactNumberAction,
} from "@/app/actions/caregiver-contact-numbers";
import {
  addKnownContact as addKnownContactAction,
  removeKnownContact as removeKnownContactAction,
  type ActionResult,
  type AddKnownContactInput,
  type RemoveKnownContactInput,
} from "@/app/actions/known-contacts";

import {
  addBlockedNumber as addBlockedNumberAction,
  removeBlockedNumber as removeBlockedNumberAction,
  type AddBlockedNumberInput,
  type BlockedNumberResult,
  type RemoveBlockedNumberInput,
} from "@/app/actions/blocked-numbers";
import {
  setFamilyContact as setFamilyContactAction,
  setPrimaryContact as setPrimaryContactAction,
  type SetFamilyContactInput,
  type SetPrimaryContactInput,
} from "@/app/actions/known-contacts";

/** The route whose RSC data is revalidated after a successful mutation. */
const CAREGIVER_DASHBOARD_PATH = "/caregiver";

/**
 * Adds a Known_Contact, then revalidates the caregiver dashboard on success so
 * the updated list re-renders (Req 9.5). A failure result is returned as-is and
 * nothing is revalidated, preserving the prior list (Req 9.7).
 */
export const addKnownContact = async (
  input: AddKnownContactInput,
): Promise<ActionResult> => {
  const result = await addKnownContactAction(input);
  if (result.ok) revalidatePath(CAREGIVER_DASHBOARD_PATH);
  return result;
};

/**
 * Removes a Known_Contact, then revalidates the caregiver dashboard on success
 * so the updated list re-renders (Req 9.6). A failure result is returned as-is
 * and nothing is revalidated, preserving the prior list (Req 9.7).
 */
export const removeKnownContact = async (
  input: RemoveKnownContactInput,
): Promise<ActionResult> => {
  const result = await removeKnownContactAction(input);
  if (result.ok) revalidatePath(CAREGIVER_DASHBOARD_PATH);
  return result;
};

/** Blocks a number, then revalidates the dashboard on success (Req 2.1). */
export const addBlockedNumber = async (
  input: AddBlockedNumberInput,
): Promise<BlockedNumberResult> => {
  const result = await addBlockedNumberAction(input);
  if (result.ok) revalidatePath(CAREGIVER_DASHBOARD_PATH);
  return result;
};

/** Unblocks a number, then revalidates the dashboard on success (Req 2.3). */
export const removeBlockedNumber = async (
  input: RemoveBlockedNumberInput,
): Promise<BlockedNumberResult> => {
  const result = await removeBlockedNumberAction(input);
  if (result.ok) revalidatePath(CAREGIVER_DASHBOARD_PATH);
  return result;
};

/** Sets or clears the family flag, then revalidates on success (Req 12.1). */
export const setFamilyContact = async (
  input: SetFamilyContactInput,
): Promise<ActionResult> => {
  const result = await setFamilyContactAction(input);
  if (result.ok) revalidatePath(CAREGIVER_DASHBOARD_PATH);
  return result;
};

/** Sets the primary family contact, then revalidates on success (Req 12.3). */
export const setPrimaryContact = async (
  input: SetPrimaryContactInput,
): Promise<ActionResult> => {
  const result = await setPrimaryContactAction(input);
  if (result.ok) revalidatePath(CAREGIVER_DASHBOARD_PATH);
  return result;
};

/** Uniform result shape the dashboard controls render (typed error, no data change). */
export interface DashboardActionResult {
  readonly ok: boolean;
  readonly message?: string;
  /** Offending form field, when the underlying action names one. */
  readonly field?: string;
  /** Stable machine-readable failure code, when the underlying action has one. */
  readonly code?: string;
  /** Unmet Forwarding_Gate conditions returned by Send test call. */
  readonly unmetConditions?: readonly string[];
  /** The new Senior's id after a successful add. */
  readonly seniorId?: string;
  /** Stripe Checkout URL to send the browser to, after starting a payment. */
  readonly url?: string;
}

const UNAUTHENTICATED: DashboardActionResult = {
  ok: false,
  code: "unauthorized",
  message: "Please sign in again.",
};

/** Resolves the acting Caregiver's user id from the session; never from the client. */
const sessionUserId = async (): Promise<string | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user.id ?? null;
};

/** Narrows any typed action result into {@link DashboardActionResult}, revalidating on success. */
const finish = (result: {
  readonly ok: boolean;
  readonly message?: string;
  readonly field?: string;
  readonly code?: string;
  readonly unmetConditions?: readonly string[];
  readonly seniorId?: string;
}): DashboardActionResult => {
  if (result.ok) {
    revalidatePath(CAREGIVER_DASHBOARD_PATH);
    return { ok: true, seniorId: result.seniorId };
  }
  return {
    ok: false,
    message: result.message,
    field: result.field,
    code: result.code,
    unmetConditions: result.unmetConditions,
  };
};

/** Creates a Senior account linked to the session Caregiver (Req 1.1). */
export const addSenior = async (input: {
  email?: string;
  username?: string;
  password: string;
  name: string;
  personalNumber: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  // Payment comes first: adding a senior uses up one paid seat.
  const seatId = await findAvailableSeatId(caregiverUserId);
  if (!seatId) {
    return {
      ok: false,
      code: "payment_required",
      message: "Start a plan to add a senior.",
    };
  }
  const result = await createSeniorProfileAction({ ...input, caregiverUserId });
  if (result.ok) {
    // If a concurrent add took the seat first, the senior still exists but is
    // not subscribed; the dashboard shows Subscribe for them.
    const assigned = await assignSeatToSenior(seatId, result.seniorId);
    // Buy the Protection_Number after the response; the result never depends on it.
    if (assigned) {
      scheduleAutomaticProvisioning({ caregiverUserId, seniorId: result.seniorId });
    }
  }
  return finish(result);
};

/** Starts Stripe Checkout, for a new seat or for an existing senior. */
export const startCheckout = async (input?: {
  seniorId?: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  const seniorId = input?.seniorId;
  if (seniorId) {
    const denied = await requireLink(caregiverUserId, seniorId);
    if (denied) return denied;
    // Use an already-paid seat before charging again.
    const hasRow = await prisma.subscription.findUnique({ where: { seniorId }, select: { id: true } });
    const seatId = hasRow ? null : await findAvailableSeatId(caregiverUserId);
    if (seatId && (await assignSeatToSenior(seatId, seniorId))) {
      revalidatePath(CAREGIVER_DASHBOARD_PATH);
      return { ok: true };
    }
  }
  const result = await startFamilyCheckout({ caregiverUserId, seniorId });
  if (!result.ok) return { ok: false, code: result.code, message: result.message };
  return { ok: true, url: result.url };
};

/** Saves the Senior's Personal_Number (Req 2). */
export const updatePersonalNumber = async (input: {
  seniorId: string;
  personalNumber: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  return finish(await savePersonalNumberAction({ ...input, caregiverUserId }));
};

/** Provisions a Protection_Number with an optional 3-digit area code (Req 3). */
export const getProtectionNumber = async (input: {
  seniorId: string;
  areaCode?: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  return finish(await provisionAction({ ...input, caregiverUserId }));
};

/** Releases the Senior's Protection_Number. */
export const releaseNumber = async (input: {
  seniorId: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  return finish(await releaseAction({ ...input, caregiverUserId }));
};

/** Places a test call to the Personal_Number through the Protection_Number (Req 4). */
export const sendTestCall = async (input: {
  seniorId: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  return finish(await sendTestCallAction({ ...input, caregiverUserId }));
};

/** Places a test alert call to the Escalation_Target (Req 7.6). */
export const sendTestAlert = async (input: {
  seniorId: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  return finish(await sendTestAlertAction({ ...input, caregiverUserId }));
};

/**
 * Runs `assertCareLink` for actions that take no caregiver id themselves
 * (consent). Returns a failure result when the link is missing.
 */
const requireLink = async (
  caregiverUserId: string,
  seniorId: string,
): Promise<DashboardActionResult | null> => {
  try {
    await assertCareLink(caregiverUserId, seniorId);
    return null;
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return { ok: false, code: "unauthorized", message: "You are not linked to this senior." };
    }
    throw error;
  }
};

/**
 * Read-only poll target for the Dashboard (Req 5.1). Returns the Senior's
 * provisioning state; a stale `provisioning` row is reported as `failed`
 * (Req 3.5) without writing to the database.
 */
export const getProvisioningState = async (input: {
  seniorId: string;
}): Promise<
  { ok: true; provisioningState: ProvisioningState } | { ok: false; code: "unauthorized" }
> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return { ok: false, code: "unauthorized" };
  const denied = await requireLink(caregiverUserId, input.seniorId);
  if (denied) return { ok: false, code: "unauthorized" };
  const row = await prisma.protectionNumber.findUnique({
    where: { seniorId: input.seniorId },
    select: { provisioningState: true, updatedAt: true },
  });
  if (!row) return { ok: true, provisioningState: PROVISIONING_STATES.none };
  const state =
    row.provisioningState === PROVISIONING_STATES.provisioning && isProvisioningStale(row.updatedAt)
      ? PROVISIONING_STATES.failed
      : (row.provisioningState as ProvisioningState);
  return { ok: true, provisioningState: state };
};

/** Records the Senior's consent for the Protection_Number on file. */
export const confirmConsent = async (input: {
  seniorId: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  const denied = await requireLink(caregiverUserId, input.seniorId);
  if (denied) return denied;
  const protection = await prisma.protectionNumber.findUnique({
    where: { seniorId: input.seniorId },
    select: { e164Number: true },
  });
  if (!protection) {
    return {
      ok: false,
      code: "no_protection_number",
      message: "Get a protection number before recording consent.",
    };
  }
  return finish(
    await submitConsentAction({
      seniorId: input.seniorId,
      protectionNumber: protection.e164Number,
    }),
  );
};

/** Withdraws the Senior's consent. */
export const revokeConsent = async (input: {
  seniorId: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  const denied = await requireLink(caregiverUserId, input.seniorId);
  if (denied) return denied;
  return finish(await withdrawConsentAction({ seniorId: input.seniorId }));
};

/** Starts the Family_Plan subscription for the Senior. */
export const subscribeSenior = async (input: {
  seniorId: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  return finish(await subscribeAction({ ...input, caregiverUserId }));
};

/** Cancels the Senior's Family_Plan subscription. */
export const cancelSubscription = async (input: {
  seniorId: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  return finish(await cancelAction({ ...input, caregiverUserId }));
};

/** Unlinks the Senior from the session Caregiver. */
export const unlinkSenior = async (input: {
  seniorId: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  return finish(await removeCareLinkAction({ ...input, caregiverUserId }));
};

/** Saves a Caregiver_Contact_Number (Req 6). */
export const addContactNumber = async (input: {
  phoneNumber: string;
  label?: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  return finish(await saveContactNumberAction({ ...input, caregiverUserId }));
};

/** Marks one Caregiver_Contact_Number primary. */
export const makeContactNumberPrimary = async (input: {
  contactNumberId: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  return finish(await setPrimaryContactNumberAction({ ...input, caregiverUserId }));
};

/** Removes a Caregiver_Contact_Number. */
export const deleteContactNumber = async (input: {
  contactNumberId: string;
}): Promise<DashboardActionResult> => {
  const caregiverUserId = await sessionUserId();
  if (!caregiverUserId) return UNAUTHENTICATED;
  return finish(await removeContactNumberAction({ ...input, caregiverUserId }));
};
