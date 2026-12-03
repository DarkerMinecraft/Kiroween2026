/**
 * Server-side data loaders for the Caregiver_Dashboard (Req 9).
 *
 * These run inside the authenticated request (React Server Components) and read
 * directly through Prisma — no client-side fetching (workspace rule: favor
 * RSC/SSR). Every per-Senior read is scoped by {@link assertCareLink} so a
 * Caregiver can only see data for a Senior they hold an active Care_Link to
 * (Req 9.4); an unauthorized request throws {@link AuthorizationError} and
 * returns no Senior data.
 *
 * All exports are arrow-function consts with named exports and prefer
 * interfaces over type aliases (workspace Next.js rules).
 */

import { assertCareLink } from "@/lib/authz";
import {
  PROVISIONING_STATES,
  SUBSCRIPTION_STATES,
  isProvisioningStale,
  type CallDisposition,
  type ProvisioningState,
  type RiskCategory,
  type SubscriptionState,
} from "@/lib/constants";
import { prisma } from "@/lib/prisma";
import { isPlaceholderEmail } from "@/lib/placeholder-email";
import { loadEscalationTarget } from "@/lib/escalation";
import { isUsablePersonalNumber } from "@/lib/inbound-routing";
import {
  deriveSubscriptionState,
  isForwardingActive,
  type SubscriptionStateInput,
} from "@/lib/screening";
import { maskPhoneNumber } from "@/lib/dashboard/mask-phone";
import {
  deriveUnmetConditions,
  type UnmetCondition,
} from "@/lib/dashboard/forwarding-conditions";
import {
  deriveSetupChecklist,
  type ChecklistStep,
} from "@/lib/dashboard/setup-checklist";
import { deriveSeniorStatus } from "@/lib/dashboard/senior-status";
import type { SeniorStatus } from "@/lib/constants";

/** What to show for a Senior: the username when the email is a placeholder. */
const contactFor = (email: string, username: string | null | undefined): string =>
  isPlaceholderEmail(email) && username ? username : email;

/** Default Family_Plan monthly price in cents. */
export const DEFAULT_FAMILY_PRICE_CENTS = 1499;

/** A Caregiver_Contact_Number prepared for display; the raw number is never exposed. */
export interface CaregiverContactNumberView {
  readonly id: string;
  readonly label: string | null;
  readonly isPrimary: boolean;
  /** Masked to the last 4 digits. */
  readonly maskedNumber: string;
}

/**
 * Resolves the Family_Plan price from `STRIPE_FAMILY_PRICE_CENTS`, falling back
 * to {@link DEFAULT_FAMILY_PRICE_CENTS} when unset or not a positive integer.
 */
export const resolveFamilyPlanPriceCents = (): number => {
  const raw = process.env.STRIPE_FAMILY_PRICE_CENTS?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_FAMILY_PRICE_CENTS;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_FAMILY_PRICE_CENTS;
};

/** A single linked Senior shown in the dashboard's Senior list (Req 9.1). */
export interface LinkedSenior {
  /** The `SeniorProfile.id`. */
  readonly id: string;
  /** The Senior's display name, or `null` when the account has none. */
  readonly name: string | null;
  /** The Senior's email, or the username when the email is a placeholder. */
  readonly contact: string;
}

/** A Call_Record row rendered in the selected Senior's call history (Req 9.3). */
export interface CallRecordView {
  readonly id: string;
  /** Normalized E.164 caller number, or the raw value on normalization failure. */
  readonly callerNumber: string;
  /** Known_Contact display name stamped at call time, when one matched. */
  readonly knownContactName: string | null;
  /** Call start timestamp (UTC). */
  readonly startedAt: Date;
  /** Call end timestamp (UTC), or `null` when the call did not complete. */
  readonly endedAt: Date | null;
  readonly screeningOutcome: string;
  readonly riskCategory: RiskCategory | null;
  readonly riskScore: number | null;
  readonly disposition: CallDisposition;
  /** The AI Call_Report for this call, when one is available (Req 9.3). */
  readonly report: CallReportView | null;
  /** How the live Call_Session ended (CALL_OUTCOMES), or `null` when none (Req 14.6). */
  readonly sessionOutcome: string | null;
  /** Red-flag sentences surfaced during the live call, oldest first (Req 14.3). */
  readonly flaggedEvents: readonly FlaggedEventView[];
}

/** A Flagged_Event linked to a Call_Record through its Call_Session (Req 14.3). */
export interface FlaggedEventView {
  readonly id: string;
  readonly occurredAt: Date;
  readonly redFlagSentence: string;
  readonly riskScore: number | null;
}

/** A Blocked_Number row with the control to remove it (Req 2.1). */
export interface BlockedNumberView {
  readonly id: string;
  readonly e164Number: string;
}

/** An AI Call_Report shown alongside its Call_Record (Req 9.3, 8.2). */
export interface CallReportView {
  readonly statedPurpose: string;
  readonly riskCategory: RiskCategory;
  readonly reasonText: string;
  /** False when report generation failed and the report is unavailable (Req 8.6). */
  readonly available: boolean;
}

/** A Known_Contact row with the controls to remove it (Req 9.3, 9.6). */
export interface KnownContactView {
  readonly id: string;
  readonly e164Number: string;
  readonly displayName: string | null;
  /** Family_Contact flag (Req 12.1). */
  readonly isFamily: boolean;
  /** Primary_Family_Contact flag (Req 12.3). */
  readonly isPrimary: boolean;
}

/** The Protection_Number provisioning status presented for the Senior (Req 9.8). */
export interface ProtectionNumberView {
  /** Exactly one of {@link PROVISIONING_STATES} (Req 9.8). */
  readonly provisioningState: ProvisioningState;
  /** The provisioned E.164 Protection_Number, or `null` when none exists. */
  readonly e164Number: string | null;
}

/** The Subscription state shown for the selected Senior (Req 9.3). */
export interface SubscriptionView {
  /** Current Subscription state, or `null` when the Senior has no Subscription. */
  readonly state: SubscriptionState | null;
  /** Monthly price snapshot in cents, or `null` when unknown. */
  readonly monthlyPriceCents: number | null;
}

/** The full detail payload for a selected, linked Senior (Req 9.3). */
export interface SeniorDetail {
  readonly senior: LinkedSenior;
  readonly callRecords: readonly CallRecordView[];
  readonly knownContacts: readonly KnownContactView[];
  readonly blockedNumbers: readonly BlockedNumberView[];
  readonly protectionNumber: ProtectionNumberView;
  readonly subscription: SubscriptionView;
  /** Masked Personal_Number, or `null` when none is saved. */
  readonly maskedPersonalNumber: string | null;
  /** True when the stored Personal_Number is a valid, plus-prefixed E.164 number. */
  readonly personalNumberUsable: boolean;
  /** Whether the Forwarding_Gate is currently open for this Senior. */
  readonly forwardingActive: boolean;
  /** Forwarding_Gate conditions that are not met (empty when active). */
  readonly unmetConditions: readonly UnmetCondition[];
  readonly checklist: readonly ChecklistStep[];
  readonly status: SeniorStatus;
  /** Masked Escalation_Target, or `null` when none resolves. */
  readonly maskedEscalationTarget: string | null;
  /** The acting Caregiver's contact numbers (masked). */
  readonly caregiverContactNumbers: readonly CaregiverContactNumberView[];
  /** Family_Plan monthly price in cents. */
  readonly familyPlanPriceCents: number;
}

/**
 * Narrows a stored `provisioningState` string to a {@link ProvisioningState},
 * defaulting to `none` for any unexpected value so the dashboard always renders
 * exactly one defined provisioning state (Req 9.8).
 */
const toProvisioningState = (value: string): ProvisioningState => {
  const known = Object.values(PROVISIONING_STATES) as readonly string[];
  return known.includes(value)
    ? (value as ProvisioningState)
    : PROVISIONING_STATES.none;
};

/**
 * Presents a stored ProtectionNumber state. A `provisioning` row whose
 * `updatedAt` is stale is shown as `failed` (Req 3.5, 4.7). Read-only: nothing
 * is written back to the database.
 */
export const resolveProvisioningState = (
  row: { readonly provisioningState: string; readonly updatedAt?: Date | null } | null,
  now: Date = new Date(),
): ProvisioningState => {
  if (!row) return PROVISIONING_STATES.none;
  const state = toProvisioningState(row.provisioningState);
  if (
    state === PROVISIONING_STATES.provisioning &&
    row.updatedAt &&
    isProvisioningStale(row.updatedAt, now)
  ) {
    return PROVISIONING_STATES.failed;
  }
  return state;
};

/**
 * Narrows a stored `state` string to a {@link SubscriptionState}, or `null`
 * when it is absent or unrecognized.
 */
const toSubscriptionState = (value: string | null | undefined): SubscriptionState | null => {
  if (!value) return null;
  const known = Object.values(SUBSCRIPTION_STATES) as readonly string[];
  return known.includes(value) ? (value as SubscriptionState) : null;
};

/**
 * Narrows a stored `riskCategory` string to a {@link RiskCategory}, or `null`
 * when it is absent or unrecognized.
 */
const toRiskCategory = (value: string | null | undefined): RiskCategory | null => {
  if (!value) return null;
  const known: readonly string[] = ["Known", "Allowed", "Spam", "Fraud"];
  return known.includes(value) ? (value as RiskCategory) : null;
};

/**
 * Loads the list of Seniors to whom the Caregiver holds an active Care_Link
 * (Req 9.1). Returns an empty array when none are linked, so the dashboard can
 * render the empty state without treating "no seniors" as an error (Req 9.2).
 */
export const loadLinkedSeniors = async (
  caregiverUserId: string,
): Promise<readonly LinkedSenior[]> => {
  const caregiver = await prisma.caregiverProfile.findUnique({
    where: { userId: caregiverUserId },
    select: { id: true },
  });

  // No CaregiverProfile means no links; render the empty state (Req 9.2).
  if (!caregiver) return [];

  const links = await prisma.careLink.findMany({
    where: { caregiverId: caregiver.id, active: true },
    orderBy: { createdAt: "asc" },
    select: {
      senior: {
        select: {
          id: true,
          user: { select: { name: true, email: true, username: true } },
        },
      },
    },
  });

  return links.map((link) => ({
    id: link.senior.id,
    name: link.senior.user.name ?? null,
    contact: contactFor(link.senior.user.email, link.senior.user.username),
  }));
};

/**
 * Loads the Caregiver's own contact numbers (masked), oldest first. Returns an
 * empty array when the account has no CaregiverProfile.
 */
export const loadCaregiverContactNumbers = async (
  caregiverUserId: string,
): Promise<readonly CaregiverContactNumberView[]> => {
  const caregiver = await prisma.caregiverProfile.findUnique({
    where: { userId: caregiverUserId },
    select: {
      contactNumbers: {
        orderBy: { createdAt: "asc" },
        select: { id: true, e164Number: true, label: true, isPrimary: true },
      },
    },
  });
  return (caregiver?.contactNumbers ?? []).map((number) => ({
    id: number.id,
    label: number.label ?? null,
    isPrimary: number.isPrimary,
    maskedNumber: maskPhoneNumber(number.e164Number),
  }));
};

/**
 * Loads the full dashboard detail for a single Senior the Caregiver has
 * selected, scoped by {@link assertCareLink} (Req 9.3, 9.4).
 *
 * Throws {@link AuthorizationError} when no active Care_Link exists between the
 * Caregiver and the Senior; the caller surfaces that as "not linked" and shows
 * no data for that Senior (Req 9.4). On success returns the Senior's
 * Call_Records (newest first) with their Call_Reports, Known_Contacts,
 * Protection_Number provisioning status (exactly one defined state, Req 9.8),
 * and Subscription state.
 */
export const loadSeniorDetail = async (
  caregiverUserId: string,
  seniorId: string,
): Promise<SeniorDetail> => {
  // Authorization first: a missing/inactive Care_Link throws before any Senior
  // data is read, so an unauthorized request returns no data (Req 9.4).
  await assertCareLink(caregiverUserId, seniorId);

  const senior = await prisma.seniorProfile.findUnique({
    where: { id: seniorId },
    select: {
      id: true,
      user: { select: { name: true, email: true, username: true } },
      personalNumber: true,
      protectionNumber: {
        select: {
          provisioningState: true,
          e164Number: true,
          personalNumber: true,
          updatedAt: true,
        },
      },
      subscription: {
        select: { state: true, monthlyPriceCents: true },
      },
      consent: { select: { withdrawn: true } },
      partnerMembership: {
        select: {
          active: true,
          partner: { select: { subscription: { select: { state: true } } } },
        },
      },
      knownContacts: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          e164Number: true,
          displayName: true,
          isFamily: true,
          isPrimary: true,
        },
      },
      blockedNumbers: {
        orderBy: { createdAt: "asc" },
        select: { id: true, e164Number: true },
      },
      callRecords: {
        orderBy: { startedAt: "desc" },
        select: {
          id: true,
          callerNumber: true,
          knownContactName: true,
          startedAt: true,
          endedAt: true,
          screeningOutcome: true,
          riskCategory: true,
          riskScore: true,
          disposition: true,
          report: {
            select: {
              statedPurpose: true,
              riskCategory: true,
              reasonText: true,
              available: true,
            },
          },
          callSession: {
            select: {
              outcome: true,
              flaggedEvents: {
                orderBy: { occurredAt: "asc" },
                select: {
                  id: true,
                  occurredAt: true,
                  redFlagSentence: true,
                  riskScore: true,
                },
              },
            },
          },
        },
      },
    },
  });

  // The Care_Link assertion passed, so the Senior exists; this guards the type.
  if (!senior) {
    throw new Error(`Senior ${seniorId} not found after care-link assertion`);
  }

  const provisioningState = resolveProvisioningState(senior.protectionNumber);
  const hasValidConsent = senior.consent != null && !senior.consent.withdrawn;
  const subscriptionState: SubscriptionStateInput = deriveSubscriptionState({
    subscription: senior.subscription ?? null,
    partnerMembership: senior.partnerMembership ?? null,
  });
  const forwardingActive = isForwardingActive({ hasValidConsent, subscriptionState });
  const personalNumber =
    senior.personalNumber || senior.protectionNumber?.personalNumber || null;
  const [caregiverContactNumbers, escalationTarget] = await Promise.all([
    loadCaregiverContactNumbers(caregiverUserId),
    loadEscalationTarget(seniorId),
  ]);

  return {
    senior: {
      id: senior.id,
      name: senior.user.name ?? null,
      contact: contactFor(senior.user.email, senior.user.username),
    },
    maskedPersonalNumber: personalNumber ? maskPhoneNumber(personalNumber) : null,
    personalNumberUsable: isUsablePersonalNumber(personalNumber),
    forwardingActive,
    unmetConditions: deriveUnmetConditions(hasValidConsent, subscriptionState),
    checklist: deriveSetupChecklist({
      personalNumber,
      provisioningState,
      hasValidConsent,
      subscriptionState,
      contactNumberCount: caregiverContactNumbers.length,
    }),
    status: deriveSeniorStatus({ forwardingActive, provisioningState, subscriptionState }),
    maskedEscalationTarget: escalationTarget ? maskPhoneNumber(escalationTarget) : null,
    caregiverContactNumbers,
    familyPlanPriceCents: resolveFamilyPlanPriceCents(),
    callRecords: senior.callRecords.map((record) => ({
      id: record.id,
      callerNumber: record.callerNumber,
      knownContactName: record.knownContactName ?? null,
      startedAt: record.startedAt,
      endedAt: record.endedAt ?? null,
      screeningOutcome: record.screeningOutcome,
      riskCategory: toRiskCategory(record.riskCategory),
      riskScore: record.riskScore ?? null,
      disposition: record.disposition as CallDisposition,
      report: record.report
        ? {
            statedPurpose: record.report.statedPurpose,
            riskCategory: toRiskCategory(record.report.riskCategory) ?? "Allowed",
            reasonText: record.report.reasonText,
            available: record.report.available,
          }
        : null,
      sessionOutcome: record.callSession?.outcome ?? null,
      flaggedEvents: (record.callSession?.flaggedEvents ?? []).map((event) => ({
        id: event.id,
        occurredAt: event.occurredAt,
        redFlagSentence: event.redFlagSentence,
        riskScore: event.riskScore ?? null,
      })),
    })),
    knownContacts: senior.knownContacts.map((contact) => ({
      id: contact.id,
      e164Number: contact.e164Number,
      displayName: contact.displayName ?? null,
      isFamily: contact.isFamily,
      isPrimary: contact.isPrimary,
    })),
    blockedNumbers: senior.blockedNumbers.map((blocked) => ({
      id: blocked.id,
      e164Number: blocked.e164Number,
    })),
    protectionNumber: {
      provisioningState,
      e164Number: senior.protectionNumber?.e164Number ?? null,
    },
    subscription: {
      state: toSubscriptionState(senior.subscription?.state),
      monthlyPriceCents: senior.subscription?.monthlyPriceCents ?? null,
    },
  };
};

/**
 * Loads the status badge value for each of the Caregiver's actively linked
 * Seniors, keyed by `SeniorProfile.id`. Reads only the fields the badge needs,
 * scoped to the Caregiver's active Care_Links (Req 8.1, 8.3).
 */
export const loadLinkedSeniorStatuses = async (
  caregiverUserId: string,
): Promise<Readonly<Record<string, SeniorStatus>>> => {
  const links = await prisma.careLink.findMany({
    where: { active: true, caregiver: { userId: caregiverUserId } },
    select: {
      senior: {
        select: {
          id: true,
          protectionNumber: { select: { provisioningState: true, updatedAt: true } },
          subscription: { select: { state: true, monthlyPriceCents: true } },
          consent: { select: { withdrawn: true } },
          partnerMembership: {
            select: {
              active: true,
              partner: { select: { subscription: { select: { state: true } } } },
            },
          },
        },
      },
    },
  });

  const statuses: Record<string, SeniorStatus> = {};
  for (const { senior } of links) {
    const provisioningState = resolveProvisioningState(senior.protectionNumber);
    const hasValidConsent = senior.consent != null && !senior.consent.withdrawn;
    const subscriptionState: SubscriptionStateInput = deriveSubscriptionState({
      subscription: senior.subscription ?? null,
      partnerMembership: senior.partnerMembership ?? null,
    });
    statuses[senior.id] = deriveSeniorStatus({
      forwardingActive: isForwardingActive({ hasValidConsent, subscriptionState }),
      provisioningState,
      subscriptionState,
    });
  }
  return statuses;
};
