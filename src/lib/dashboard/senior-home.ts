/**
 * Senior_Dashboard home loader (`src/lib/dashboard/senior-home.ts`).
 *
 * Loads everything the redesigned Senior_Dashboard renders for the
 * *authenticated* Senior: protection status, the 24-hour "Today" summary,
 * recent calls with plain-language outcomes, Known_Contacts, Blocked_Numbers,
 * the Escalation_Target and the stored Senior_Preferences. The Senior is
 * resolved from the account's user id, and every query is scoped to that
 * resolved SeniorProfile, so another Senior's data never appears
 * (Req 10.1-10.3, 10.15).
 */

import { loadSeniorPreferences, type SeniorPreferencesView } from "@/app/actions/senior-preferences";
import {
  CALL_DISPOSITIONS,
  FORWARDING_STATES,
  PROVISIONING_STATES,
  type ForwardingState,
} from "@/lib/constants";
import { chooseOutcomeValue, deriveRiskLabel } from "@/lib/dashboard/call-display";
import { labelForDisposition } from "@/lib/dashboard/disposition-labels";
import { maskPhoneNumber } from "@/lib/dashboard/mask-phone";
import { SeniorProfileNotFoundError } from "@/lib/dashboard/senior";
import { loadEscalationTarget } from "@/lib/escalation";
import { prisma } from "@/lib/prisma";

/** Most recent calls shown. */
const RECENT_CALL_LIMIT = 20;
/** Length of the "Today" window. */
const TODAY_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Shown when the Escalation_Target has no saved name. */
const FALLBACK_TARGET_NAME = "Your caregiver";

/** Plain-language outcome labels for a Senior. Unknown values fall back to the shared labels. */
const SENIOR_OUTCOME_LABELS: Readonly<Record<string, string>> = {
  connected: "You took this call",
  known_contact: "Someone you know",
  message_taken: "They left a message",
  message: "They left a message",
  blocked: "Blocked",
  caller_hung_up: "Caller hung up",
  senior_no_answer: "You did not answer",
  forwarding_inactive: "Not passed on to you",
  not_forwarded: "Not passed on to you",
  declined: "Stopped before reaching you",
  unscreened: "Not checked",
  screening: "Being checked",
  recording_failure: "Not recorded",
  spam: "Spam call",
  fraud: "Likely fraud",
};

/** Returns the Senior-facing label for a stored outcome value. */
export const labelForSeniorOutcome = (value: string): string =>
  Object.prototype.hasOwnProperty.call(SENIOR_OUTCOME_LABELS, value)
    ? SENIOR_OUTCOME_LABELS[value]
    : labelForDisposition(value);

export interface SeniorHomeCallView {
  readonly id: string;
  readonly callerName: string | null;
  readonly callerNumber: string;
  readonly timestamp: Date;
  readonly outcomeLabel: string;
  /** True when the call was flagged as a possible scam (shows "Scam warning"). */
  readonly isFlagged: boolean;
}

export interface SeniorHomeTodayView {
  readonly received: number;
  readonly screened: number;
  readonly blocked: number;
  readonly flagged: number;
}

export interface SeniorHomeProtectionView {
  readonly forwardingStatus: ForwardingState;
  /** The Protection_Number, or null when none is active. */
  readonly protectionNumber: string | null;
  /** Null when no Escalation_Target exists. */
  readonly escalationTarget: {
    readonly name: string;
    readonly maskedNumber: string;
  } | null;
}

export interface SeniorHomeData {
  readonly protection: SeniorHomeProtectionView;
  readonly today: SeniorHomeTodayView;
  readonly calls: readonly SeniorHomeCallView[];
  readonly knownContacts: readonly {
    readonly id: string;
    readonly e164Number: string;
    readonly displayName: string | null;
  }[];
  readonly blockedNumbers: readonly { readonly id: string; readonly e164Number: string }[];
  readonly preferences: SeniorPreferencesView;
}

/** Looks up a display name for the Escalation_Target number, scoped to this Senior. */
const resolveTargetName = async (seniorId: string, e164Number: string): Promise<string> => {
  const contact = await prisma.knownContact.findFirst({
    where: { seniorId, e164Number },
    select: { displayName: true },
  });
  if (contact?.displayName) return contact.displayName;

  const caregiverNumber = await prisma.caregiverContactNumber.findFirst({
    where: {
      e164Number,
      caregiver: { careLinks: { some: { seniorId, active: true } } },
    },
    select: { label: true },
  });
  return caregiverNumber?.label || FALLBACK_TARGET_NAME;
};

/**
 * Loads the Senior_Dashboard data for the Better Auth `User.id`
 * `seniorUserId`. Throws {@link SeniorProfileNotFoundError} when the account has
 * no SeniorProfile; any database failure propagates to `error.tsx`.
 */
export const loadSeniorHome = async (seniorUserId: string): Promise<SeniorHomeData> => {
  const senior = await prisma.seniorProfile.findUnique({
    where: { userId: seniorUserId },
    select: {
      id: true,
      forwardingActive: true,
      protectionNumber: { select: { e164Number: true, provisioningState: true } },
    },
  });
  if (!senior) throw new SeniorProfileNotFoundError(seniorUserId);

  const seniorId = senior.id;
  const since = new Date(Date.now() - TODAY_WINDOW_MS);
  const todayWhere = { seniorId, startedAt: { gte: since } };

  const [
    preferences,
    targetNumber,
    callRecords,
    knownContacts,
    blockedNumbers,
    received,
    screened,
    blocked,
    flagged,
  ] = await Promise.all([
    loadSeniorPreferences(seniorId),
    loadEscalationTarget(seniorId),
    prisma.callRecord.findMany({
      where: { seniorId },
      orderBy: { startedAt: "desc" },
      take: RECENT_CALL_LIMIT,
      select: {
        id: true,
        callerNumber: true,
        knownContactName: true,
        startedAt: true,
        screeningOutcome: true,
        disposition: true,
        callSession: {
          select: { outcome: true, flaggedEvents: { select: { riskScore: true } } },
        },
      },
    }),
    prisma.knownContact.findMany({
      where: { seniorId },
      orderBy: { createdAt: "desc" },
      select: { id: true, e164Number: true, displayName: true },
    }),
    prisma.blockedNumber.findMany({
      where: { seniorId },
      orderBy: { createdAt: "desc" },
      select: { id: true, e164Number: true },
    }),
    prisma.callRecord.count({ where: todayWhere }),
    prisma.callRecord.count({
      where: {
        ...todayWhere,
        disposition: {
          notIn: [
            CALL_DISPOSITIONS.notForwarded,
            CALL_DISPOSITIONS.unscreened,
            "blocked",
          ],
        },
        screeningOutcome: { not: "known_contact" },
      },
    }),
    prisma.callRecord.count({ where: { ...todayWhere, disposition: "blocked" } }),
    prisma.callRecord.count({
      where: { ...todayWhere, callSession: { is: { flaggedEvents: { some: {} } } } },
    }),
  ]);

  const escalationTarget = targetNumber
    ? {
        name: await resolveTargetName(seniorId, targetNumber),
        maskedNumber: maskPhoneNumber(targetNumber),
      }
    : null;

  const isActive = senior.protectionNumber?.provisioningState === PROVISIONING_STATES.active;

  return {
    protection: {
      forwardingStatus: senior.forwardingActive
        ? FORWARDING_STATES.active
        : FORWARDING_STATES.inactive,
      protectionNumber: isActive ? (senior.protectionNumber?.e164Number ?? null) : null,
      escalationTarget,
    },
    today: { received, screened, blocked, flagged },
    calls: callRecords.map((record) => {
      const flaggedEvents = record.callSession?.flaggedEvents ?? [];
      const outcomeValue = chooseOutcomeValue({
        screeningOutcome: record.screeningOutcome,
        disposition: record.disposition,
        sessionOutcome: record.callSession?.outcome ?? null,
        reportOutcome: null,
      });
      return {
        id: record.id,
        callerName: record.knownContactName,
        callerNumber: record.callerNumber,
        timestamp: record.startedAt,
        outcomeLabel: labelForSeniorOutcome(outcomeValue),
        isFlagged: deriveRiskLabel({ riskCategory: null, riskScore: null, flaggedEvents })
          .isWarning,
      };
    }),
    knownContacts,
    blockedNumbers,
    preferences,
  };
};
