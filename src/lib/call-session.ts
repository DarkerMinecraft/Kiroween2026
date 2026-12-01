import { prisma } from "@/lib/prisma";
import {
  CALL_OUTCOMES,
  WHISPER_COOLDOWN_MS,
  type CallOutcome,
} from "@/lib/constants";

/** Text played privately to the Senior when the Caller hangs up. */
export const CALLER_HUNG_UP_WHISPER = "The caller hung up.";

export interface CallSessionState {
  readonly seniorJoined: boolean;
  /** Senior_Leg answered, independent of Conference join. */
  readonly seniorLegAnswered: boolean;
  readonly endedAt: Date | null;
}

export type HangupEvent =
  | { readonly type: "caller_leg_ended" }
  | { readonly type: "conference_empty_before_senior" }
  | { readonly type: "senior_leg_answered" }
  | { readonly type: "senior_leg_ended" }
  | { readonly type: "senior_dial_timeout" }
  | { readonly type: "senior_dial_failed" };

export interface HangupResolution {
  readonly outcome: CallOutcome | null;
  readonly whisperToSenior: string | null;
  readonly endSeniorLeg: boolean;
  readonly endFamilyLegs: boolean;
  /** True when the Caller must be hung up so they are never left on hold. */
  readonly endCallerLeg: boolean;
}

const NO_ACTION: HangupResolution = {
  outcome: null,
  whisperToSenior: null,
  endSeniorLeg: false,
  endFamilyLegs: false,
  endCallerLeg: false,
};

/**
 * Pure hang-up state machine (Requirements 5.4-5.10). Which of two racing
 * terminal events may call this is decided beforehand by `claimOutcome`.
 */
export const resolveHangupOutcome = (
  state: CallSessionState,
  event: HangupEvent,
): HangupResolution => {
  switch (event.type) {
    case "senior_leg_answered":
      return NO_ACTION;

    case "caller_leg_ended":
    case "conference_empty_before_senior":
      if (state.seniorJoined) {
        // Conference-empty after the Senior joined is the same as the Caller leaving.
        return {
          outcome: CALL_OUTCOMES.connected,
          whisperToSenior: CALLER_HUNG_UP_WHISPER,
          endSeniorLeg: true,
          endFamilyLegs: true,
          endCallerLeg: false,
        };
      }
      return {
        outcome: CALL_OUTCOMES.callerHungUp,
        whisperToSenior: state.seniorLegAnswered ? CALLER_HUNG_UP_WHISPER : null,
        endSeniorLeg: true,
        endFamilyLegs: false,
        endCallerLeg: false,
      };

    case "senior_leg_ended":
      if (state.seniorJoined) {
        return {
          outcome: CALL_OUTCOMES.connected,
          whisperToSenior: null,
          endSeniorLeg: false,
          endFamilyLegs: true,
          endCallerLeg: true,
        };
      }
      return {
        outcome: CALL_OUTCOMES.seniorNoAnswer,
        whisperToSenior: null,
        endSeniorLeg: false,
        endFamilyLegs: false,
        endCallerLeg: true,
      };

    case "senior_dial_timeout":
    case "senior_dial_failed":
      // Only meaningful before the Senior joined; afterwards the dial is moot.
      if (state.seniorJoined) return NO_ACTION;
      return {
        outcome: CALL_OUTCOMES.seniorNoAnswer,
        whisperToSenior: null,
        endSeniorLeg: false,
        endFamilyLegs: false,
        endCallerLeg: true,
      };
  }
};

// ---------------------------------------------------------------------------
// Atomic claims. Each is a single conditional `updateMany` scoped to one
// session; exactly one concurrent request sees `count === 1`.
// ---------------------------------------------------------------------------

/**
 * Claims the warn_senior whisper slot. True when this request owns it.
 * `minGapMs` is the minimum gap since the last warning: the default, or the
 * shorter `warnSeniorGoingAlong` gap when the Senior is going along.
 */
export const claimWarnSeniorCooldown = async (
  callSessionId: string,
  now: Date,
  minGapMs: number = WHISPER_COOLDOWN_MS.warnSenior,
): Promise<boolean> => {
  const result = await prisma.callSession.updateMany({
    where: {
      id: callSessionId,
      OR: [
        { lastWarnAt: null },
        { lastWarnAt: { lte: new Date(now.getTime() - minGapMs) } },
      ],
    },
    data: { lastWarnAt: now },
  });
  return result.count === 1;
};

/** Claims the reply_to_senior whisper slot. True when this request owns it. */
export const claimReplyCooldown = async (
  callSessionId: string,
  now: Date,
): Promise<boolean> => {
  const result = await prisma.callSession.updateMany({
    where: {
      id: callSessionId,
      OR: [
        { lastReplyAt: null },
        { lastReplyAt: { lte: new Date(now.getTime() - WHISPER_COOLDOWN_MS.replyToSenior) } },
      ],
    },
    data: { lastReplyAt: now },
  });
  return result.count === 1;
};

/**
 * Records when the whisper that just played should finish. Only ever moves
 * `whisperBusyUntil` later, so a slow request cannot shorten a newer whisper's
 * window. True when the value was written.
 */
export const markWhisperBusyUntil = async (
  callSessionId: string,
  busyUntil: Date,
): Promise<boolean> => {
  const result = await prisma.callSession.updateMany({
    where: {
      id: callSessionId,
      OR: [{ whisperBusyUntil: null }, { whisperBusyUntil: { lt: busyUntil } }],
    },
    data: { whisperBusyUntil: busyUntil },
  });
  return result.count === 1;
};

/** Claims the single Alert_Call slot for a session. */
export const claimAlertCallSlot = async (callSessionId: string): Promise<boolean> => {
  const result = await prisma.callSession.updateMany({
    where: { id: callSessionId, alertCallPlaced: false },
    data: { alertCallPlaced: true },
  });
  return result.count === 1;
};

/** First-terminal-cause-wins: writes the outcome only if none is set yet. */
export const claimOutcome = async (
  callSessionId: string,
  outcome: CallOutcome,
  endedAt: Date = new Date(),
): Promise<boolean> => {
  const result = await prisma.callSession.updateMany({
    where: { id: callSessionId, outcome: null },
    data: { outcome, endedAt },
  });
  return result.count === 1;
};

// ---------------------------------------------------------------------------
// Conditional rollbacks. Apply only while the value this request wrote is
// still current, so a later claim by another request is never clobbered.
// ---------------------------------------------------------------------------

/** Restores `lastWarnAt` after a failed whisper. True when the rollback applied. */
export const rollbackWarnSeniorCooldown = async (
  callSessionId: string,
  claimedAt: Date,
  previousLastWarnAt: Date | null,
): Promise<boolean> => {
  const result = await prisma.callSession.updateMany({
    where: { id: callSessionId, lastWarnAt: claimedAt },
    data: { lastWarnAt: previousLastWarnAt },
  });
  return result.count === 1;
};

/** Restores `lastReplyAt` after a failed whisper. True when the rollback applied. */
export const rollbackReplyCooldown = async (
  callSessionId: string,
  claimedAt: Date,
  previousLastReplyAt: Date | null,
): Promise<boolean> => {
  const result = await prisma.callSession.updateMany({
    where: { id: callSessionId, lastReplyAt: claimedAt },
    data: { lastReplyAt: previousLastReplyAt },
  });
  return result.count === 1;
};

/**
 * Releases the Alert_Call claim. Call only when the dial failed before
 * SignalWire accepted it (no call id returned); never after acceptance.
 */
export const releaseAlertCallSlot = async (callSessionId: string): Promise<boolean> => {
  const result = await prisma.callSession.updateMany({
    where: { id: callSessionId, alertCallPlaced: true },
    data: { alertCallPlaced: false },
  });
  return result.count === 1;
};
