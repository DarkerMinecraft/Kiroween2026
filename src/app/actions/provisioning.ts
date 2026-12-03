"use server";

/**
 * Protection_Number provisioning Server Actions.
 *
 * `provisionProtectionNumber` buys a SignalWire number, points its inbound
 * handler at the Mabel SWML endpoint, and records an active ProtectionNumber
 * for a Senior; `releaseProtectionNumber` tears it down. Both are confined to
 * Caregivers holding an active Care_Link to the Senior (Req 4 via
 * {@link assertCareLink}).
 *
 * Failure handling follows the acceptance criteria exactly:
 * - a second provisioning for a Senior that already has an active number is
 *   rejected with the existing number retained (Req 4.2);
 * - an empty or non-E.164 Personal_Number is rejected before any provider call
 *   (Req 4.3, 4.4);
 * - a SignalWire error during provisioning records `provisioningState =
 *   "failed"`, stores NO Personal_Number, and reports failure (Req 4.6);
 * - a SignalWire error during release keeps the number active and reports
 *   failure (Req 4.8).
 */

import { prisma } from "@/lib/prisma";
import { assertCareLink, AuthorizationError } from "@/lib/authz";
import { normalizeToE164, type DefaultRegion } from "@/lib/phone";
import {
  PROVISIONING_STATES,
  SUBSCRIPTION_STATES,
  isProvisioningStale,
  type ProvisioningState,
} from "@/lib/constants";
import { inboundHandlerUrl } from "@/lib/telephony-urls";
import {
  purchaseNumber,
  configureInboundHandler,
  releaseNumber,
  TelephonyError,
} from "@/lib/signalwire";

/**
 * Discriminated-union result returned by every provisioning action. Callers
 * narrow on `ok` to read either the success payload or the typed failure.
 */
export type ActionResult<T = undefined> =
  | ({ readonly ok: true } & (T extends undefined ? object : { readonly data: T }))
  | { readonly ok: false; readonly code: ActionErrorCode; readonly message: string };

/** The reasons a provisioning action can fail, for typed caller handling. */
export type ActionErrorCode =
  | "unauthorized"
  | "already_active"
  | "invalid_personal_number"
  | "invalid_area_code"
  | "no_active_seat"
  | "provisioning_in_progress"
  | "not_provisioned"
  | "telephony_error";

/** Parameters for {@link provisionProtectionNumber}. */
export interface ProvisionProtectionNumberParams {
  /** The requesting Caregiver's `User.id`. */
  readonly caregiverUserId: string;
  /** The target `SeniorProfile.id`. */
  readonly seniorId: string;
  /**
   * Optional explicit Personal_Number override. When absent, the Senior's saved
   * `SeniorProfile.personalNumber` is used (Req 3.2).
   */
  readonly personalNumber?: string;
  /** Optional 3-digit area code to buy a local number within; defaults when absent. */
  readonly areaCode?: string;
}

/** The provisioned ProtectionNumber summary returned on success. */
export interface ProvisionedProtectionNumber {
  readonly protectionNumberId: string;
  readonly e164Number: string;
  readonly provisioningState: ProvisioningState;
}

/** Parameters for {@link releaseProtectionNumber}. */
export interface ReleaseProtectionNumberParams {
  /** The requesting Caregiver's `User.id`. */
  readonly caregiverUserId: string;
  /** The target `SeniorProfile.id`. */
  readonly seniorId: string;
}

/** The default US area code used when a caller supplies none. */
const DEFAULT_AREA_CODE = "415";

/** An area code is exactly three ASCII digits (Req 3.5). */
const AREA_CODE_PATTERN = /^\d{3}$/;

/** Prisma unique-constraint violation code, raised when two claims race to create the row. */
const UNIQUE_VIOLATION = "P2002";

const inProgressFailure = (): Extract<ActionResult, { ok: false }> => ({
  ok: false,
  code: "provisioning_in_progress",
  message: "A Protection Number is already being set up for this senior.",
});

/** True for the "no purchasable numbers" search miss raised by `purchaseNumber`. */
const isNoPurchasableNumber = (error: unknown): boolean =>
  error instanceof TelephonyError && /no purchasable number/i.test(error.message);

/**
 * Buys a number in `areaCode`. If SignalWire has none there, retries exactly
 * once with no area code restriction (Req 1.6, 2.5). Any other error, and a
 * failure of the retry itself, propagates to the caller.
 */
const purchaseWithFallback = async (areaCode: string) => {
  try {
    return await purchaseNumber({ areaCode });
  } catch (error) {
    if (!isNoPurchasableNumber(error)) throw error;
    return await purchaseNumber({});
  }
};

/**
 * Moves the Senior's row to `provisioning`, returning `false` when another call
 * got there first. A missing row is created (a unique violation means a racing
 * create won); an existing row is updated only if it still has the state and
 * `updatedAt` this call observed.
 */
const claimProvisioning = async (
  seniorId: string,
  existing: { provisioningState: string; updatedAt: Date } | null,
  personalNumber: string,
): Promise<boolean> => {
  if (!existing) {
    try {
      await prisma.protectionNumber.create({
        data: {
          seniorId,
          e164Number: `pending:${seniorId}`,
          personalNumber,
          provisioningState: PROVISIONING_STATES.provisioning,
        },
      });
      return true;
    } catch (error) {
      if ((error as { code?: string } | null)?.code === UNIQUE_VIOLATION) return false;
      throw error;
    }
  }
  const { count } = await prisma.protectionNumber.updateMany({
    where: {
      seniorId,
      provisioningState: existing.provisioningState,
      updatedAt: existing.updatedAt,
    },
    data: {
      provisioningState: PROVISIONING_STATES.provisioning,
      personalNumber,
      signalwireId: null,
    },
  });
  return count === 1;
};

const authFailure = (): Extract<ActionResult, { ok: false }> => ({
  ok: false,
  code: "unauthorized",
  message: "You are not linked to this senior.",
});

/**
 * Resolves the default region used to validate the Personal_Number, matching
 * the region applied to inbound caller numbers (`DEFAULT_PHONE_REGION`).
 */
const defaultRegion = (): DefaultRegion =>
  (process.env.DEFAULT_PHONE_REGION as DefaultRegion | undefined) ?? "US";

/**
 * Provisions a Protection_Number for a Senior and routes its inbound calls to
 * the Mabel SWML endpoint.
 *
 * Order of checks (each rejecting before any provider call so no partial state
 * is left behind): care-link authorization (Req 4 scoping), existing-active
 * rejection (Req 4.2), then Personal_Number E.164 validation (Req 4.3, 4.4).
 * Only then does it call SignalWire. A {@link TelephonyError} records a `failed`
 * ProtectionNumber with no Personal_Number and reports failure (Req 4.6); on
 * success it persists an `active` ProtectionNumber with the purchased number,
 * the Personal_Number, and the SignalWire resource id (Req 4.1, 4.5).
 */
export const provisionProtectionNumber = async (
  params: ProvisionProtectionNumberParams,
): Promise<ActionResult<ProvisionedProtectionNumber>> => {
  const { caregiverUserId, seniorId, personalNumber, areaCode } = params;

  try {
    await assertCareLink(caregiverUserId, seniorId);
  } catch (error) {
    if (error instanceof AuthorizationError) return authFailure();
    throw error;
  }

  // Validate the area code before any DB read or SignalWire call (Req 3.5).
  const trimmedAreaCode = areaCode?.trim() ?? "";
  if (trimmedAreaCode !== "" && !AREA_CODE_PATTERN.test(trimmedAreaCode)) {
    return {
      ok: false,
      code: "invalid_area_code",
      message: "The area code must be exactly 3 digits.",
    };
  }

  const existing = await prisma.protectionNumber.findUnique({
    where: { seniorId },
    select: { provisioningState: true, updatedAt: true },
  });

  if (existing && existing.provisioningState === PROVISIONING_STATES.active) {
    return {
      ok: false,
      code: "already_active",
      message: "An active Protection Number already exists for this senior.",
    };
  }

  // A fresh `provisioning` row means another call is buying a number right now.
  // A stale one is treated like `failed` and can be claimed below.
  if (
    existing &&
    existing.provisioningState === PROVISIONING_STATES.provisioning &&
    !isProvisioningStale(existing.updatedAt)
  ) {
    return inProgressFailure();
  }

  // Use the saved Personal_Number unless the caller supplied one (Req 3.2).
  let rawPersonalNumber = personalNumber;
  if (rawPersonalNumber === undefined) {
    const senior = await prisma.seniorProfile.findUnique({
      where: { id: seniorId },
      select: { personalNumber: true },
    });
    rawPersonalNumber = senior?.personalNumber ?? "";
  }

  const normalized = normalizeToE164(rawPersonalNumber, defaultRegion());
  if (!normalized.ok) {
    return {
      ok: false,
      code: "invalid_personal_number",
      message: "The personal number must be a valid phone number.",
    };
  }
  const normalizedPersonalNumber = normalized.e164;

  // Only a Senior with a Paid_Seat or an active subscription may get a number.
  // Checked before the claim so a rejected call leaves no row behind (Req 6.2).
  const seat = await prisma.subscription.findFirst({
    where: {
      seniorId,
      state: { in: [SUBSCRIPTION_STATES.active, SUBSCRIPTION_STATES.trial] },
    },
    select: { id: true },
  });
  if (!seat) {
    return {
      ok: false,
      code: "no_active_seat",
      message: "This senior needs an active plan before a Protection Number can be set up.",
    };
  }

  // Atomically claim the row as `provisioning` before touching SignalWire, so
  // concurrent calls buy at most one number (Req 3.5, 3.6).
  if (!(await claimProvisioning(seniorId, existing, normalizedPersonalNumber))) {
    return inProgressFailure();
  }

  try {
    const purchased = await purchaseWithFallback(trimmedAreaCode || DEFAULT_AREA_CODE);

    try {
      await configureInboundHandler(
        purchased.signalwireId,
        `Mabel ${purchased.e164}`,
        inboundHandlerUrl(),
      );
    } catch (configureError) {
      // Do not keep paying for a number that cannot reach Mabel (Req 2.6). A
      // release failure is logged without secrets and swallowed so the
      // original configure error is the one surfaced (Req 2.7).
      try {
        await releaseNumber(purchased.signalwireId);
      } catch (releaseError) {
        console.error("Failed to release number after configuration failure", {
          error: releaseError instanceof Error ? releaseError.name : "unknown",
          status: releaseError instanceof TelephonyError ? releaseError.status : undefined,
        });
      }
      throw configureError;
    }

    const record = await prisma.protectionNumber.upsert({
      where: { seniorId },
      create: {
        seniorId,
        e164Number: purchased.e164,
        personalNumber: normalizedPersonalNumber,
        signalwireId: purchased.signalwireId,
        provisioningState: PROVISIONING_STATES.active,
      },
      update: {
        e164Number: purchased.e164,
        personalNumber: normalizedPersonalNumber,
        signalwireId: purchased.signalwireId,
        provisioningState: PROVISIONING_STATES.active,
      },
      select: { id: true, e164Number: true, provisioningState: true },
    });

    return {
      ok: true,
      data: {
        protectionNumberId: record.id,
        e164Number: record.e164Number,
        provisioningState: record.provisioningState as ProvisioningState,
      },
    };
  } catch (error) {
    // Never leave the claimed row in `provisioning`; record the failed attempt
    // with NO Personal_Number stored (Req 4.6).
    await prisma.protectionNumber.upsert({
      where: { seniorId },
      create: {
        seniorId,
        e164Number: `failed:${seniorId}`,
        personalNumber: "",
        provisioningState: PROVISIONING_STATES.failed,
      },
      update: {
        e164Number: `failed:${seniorId}`,
        personalNumber: "",
        signalwireId: null,
        provisioningState: PROVISIONING_STATES.failed,
      },
    });

    if (error instanceof TelephonyError) {
      return {
        ok: false,
        code: "telephony_error",
        message: `Provisioning failed: ${error.message}`,
      };
    }
    throw error;
  }
};

/**
 * Releases a Senior's Protection_Number through SignalWire and deactivates
 * forwarding (Req 4.7).
 *
 * On a {@link TelephonyError} the number is left active and forwarding is
 * unchanged, and the failure is reported (Req 4.8). On success the SignalWire
 * number is released, the Senior's `forwardingActive` is cleared, and the
 * ProtectionNumber row is removed in a single transaction.
 */
export const releaseProtectionNumber = async (
  params: ReleaseProtectionNumberParams,
): Promise<ActionResult> => {
  const { caregiverUserId, seniorId } = params;

  try {
    await assertCareLink(caregiverUserId, seniorId);
  } catch (error) {
    if (error instanceof AuthorizationError) return authFailure();
    throw error;
  }

  const existing = await prisma.protectionNumber.findUnique({
    where: { seniorId },
    select: { id: true, signalwireId: true },
  });

  if (!existing) {
    return {
      ok: false,
      code: "not_provisioned",
      message: "This senior has no Protection Number to release.",
    };
  }

  try {
    if (existing.signalwireId) {
      await releaseNumber(existing.signalwireId);
    }
  } catch (error) {
    if (error instanceof TelephonyError) {
      // Keep the number active and forwarding unchanged (Req 4.8).
      return {
        ok: false,
        code: "telephony_error",
        message: `Release failed: ${error.message}`,
      };
    }
    throw error;
  }

  await prisma.$transaction([
    prisma.seniorProfile.update({
      where: { id: seniorId },
      data: { forwardingActive: false },
    }),
    prisma.protectionNumber.delete({ where: { id: existing.id } }),
  ]);

  return { ok: true };
};

