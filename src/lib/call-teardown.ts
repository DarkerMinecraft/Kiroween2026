import { randomUUID } from "node:crypto";

import { after } from "next/server";

import {
  claimOutcome,
  resolveHangupOutcome,
  type HangupEvent,
} from "@/lib/call-session";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";
import { endCall, playWhisper } from "@/lib/signalwire";

/**
 * Shared hang-up handling for the dial-status and conference-status routes
 * (task 6.6, Req 5.4-5.12, 14.3).
 *
 * Both routes can see a terminal event for the same session at nearly the same
 * time. Every terminal event goes through {@link applyHangupEvent}: the pure
 * `resolveHangupOutcome` decides what should happen, `claimOutcome` (a single
 * conditional `updateMany`) decides who may do it, and only the winner acts.
 */

/** Time the "The caller hung up." whisper needs before the Senior_Leg is ended. */
export const CALLER_HUNG_UP_PLAYBACK_MS = 2_500;

export const TEARDOWN_SESSION_SELECT = {
  id: true,
  inboundCallId: true,
  seniorLegId: true,
  seniorLegAnswered: true,
  seniorJoined: true,
  familyLegIds: true,
  callRecordId: true,
} as const;

export interface TeardownSession {
  readonly id: string;
  readonly inboundCallId: string;
  readonly seniorLegId: string | null;
  readonly seniorLegAnswered: boolean;
  readonly seniorJoined: boolean;
  readonly familyLegIds: readonly string[];
  readonly callRecordId: string | null;
}

/** Finds the Call_Session that owns a call id (Caller, Senior or Family leg) or Conference name. */
export const findTeardownSession = async (ids: {
  readonly callId: string | null;
  readonly conferenceName: string | null;
}): Promise<TeardownSession | null> => {
  const or: Array<Record<string, unknown>> = [];
  if (ids.callId) {
    or.push(
      { inboundCallId: ids.callId },
      { seniorLegId: ids.callId },
      { familyLegIds: { has: ids.callId } },
    );
  }
  if (ids.conferenceName) or.push({ conferenceName: ids.conferenceName });
  if (or.length === 0) return null;
  return prisma.callSession.findFirst({ where: { OR: or }, select: TEARDOWN_SESSION_SELECT });
};

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const safeEnd = (callId: string): Promise<void> =>
  endCall(callId).catch((error) => logError("ending call leg failed", error));

/**
 * Applies one terminal event. Returns true only for the request that won the
 * Outcome_Claim; a duplicate or the losing side of a race returns false and
 * does nothing (Req 5.12, 13.10).
 */
export const applyHangupEvent = async (
  session: TeardownSession,
  event: HangupEvent,
  stateOverride: { readonly seniorJoined?: boolean } = {},
): Promise<boolean> => {
  const resolution = resolveHangupOutcome(
    {
      seniorJoined: stateOverride.seniorJoined ?? session.seniorJoined,
      seniorLegAnswered: session.seniorLegAnswered,
      endedAt: null,
    },
    event,
  );
  if (resolution.outcome === null) return false;

  const endedAt = new Date();
  if (!(await claimOutcome(session.id, resolution.outcome, endedAt))) return false;

  // Req 14.3: end time on the CallRecord. The outcome and Flagged_Events stay on the
  // CallSession, which the CallRecord owns through `callRecordId`.
  if (session.callRecordId) {
    await prisma.callRecord
      .updateMany({ where: { id: session.callRecordId }, data: { endedAt } })
      .catch((error) => logError("storing call end time failed", error));
  }

  const act = async (): Promise<void> => {
    if (session.seniorLegId) {
      if (resolution.whisperToSenior) {
        try {
          await playWhisper({
            callId: session.seniorLegId,
            text: resolution.whisperToSenior,
            controlId: randomUUID(),
          });
          await wait(CALLER_HUNG_UP_PLAYBACK_MS);
        } catch (error) {
          logError("caller-hung-up whisper failed", error);
        }
      }
      if (resolution.endSeniorLeg) await safeEnd(session.seniorLegId);
    }
    if (resolution.endFamilyLegs) {
      await Promise.all(session.familyLegIds.map((legId) => safeEnd(legId)));
    }
    if (resolution.endCallerLeg) await safeEnd(session.inboundCallId);
  };

  try {
    after(act);
  } catch {
    // Outside a request scope: run inline.
    await act();
  }
  return true;
};
