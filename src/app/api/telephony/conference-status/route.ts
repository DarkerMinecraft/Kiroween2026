import type { NextRequest } from "next/server";

import { parseConferenceStatus, readStatusRequest } from "@/lib/call-status-events";
import { applyHangupEvent, findTeardownSession } from "@/lib/call-teardown";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";

/**
 * `/api/telephony/conference-status` receives `calling.conference` callbacks
 * (`params.status` = participant-join | participant-leave | conference-end) (task 6.6,
 * Req 5.5-5.7, 5.9-5.12, 13.5, 13.10).
 *
 * ASSUMPTION: the participant call id is `params.call_id` and the size is
 * `params.size` (steering doc, verified live); the Conference name is read from a
 * few likely keys and is only a fallback for finding the session.
 *
 *  - participant-join of the Senior_Leg: sets `seniorJoined` (and `seniorLegAnswered`).
 *  - participant-leave of the Senior_Leg: the Senior left, so every leg ends. A Senior
 *    who left was in the Conference, so the join is treated as recorded even if its
 *    callback was lost.
 *  - participant-leave of the Caller's leg, or any leave with `size: 0`, and
 *    conference-end: the Caller is gone (hung up before the Senior joined, or after).
 * Every terminal event goes through the Outcome_Claim and `resolveHangupOutcome`, so a
 * duplicate or the losing side of a race with dial-status does nothing.
 *
 * Auth: Webhook_Token required; `X-Signalwire-Signature` verified only when present.
 */

const ok = (): Response => Response.json({ ok: true }, { status: 200 });

export const POST = async (request: NextRequest): Promise<Response> => {
  const parsed = await readStatusRequest(request);
  if ("error" in parsed) return parsed.error;

  const event = parseConferenceStatus(parsed.body);
  if (!event.status) return ok();

  try {
    const session = await findTeardownSession({
      callId: event.callId,
      conferenceName: event.conferenceName,
    });
    if (!session) return ok();

    const isSenior = event.callId !== null && event.callId === session.seniorLegId;
    const isCaller = event.callId !== null && event.callId === session.inboundCallId;

    if (event.status === "participant-join") {
      if (isSenior) {
        await prisma.callSession.updateMany({
          where: { id: session.id, seniorJoined: false },
          data: { seniorJoined: true, seniorLegAnswered: true },
        });
      }
    } else if (event.status === "participant-leave") {
      if (isSenior) {
        await applyHangupEvent(session, { type: "senior_leg_ended" }, { seniorJoined: true });
      } else if (isCaller) {
        await applyHangupEvent(session, { type: "caller_leg_ended" });
      } else if (event.size === 0) {
        await applyHangupEvent(session, { type: "conference_empty_before_senior" });
      }
    } else if (event.status === "conference-end") {
      await applyHangupEvent(session, { type: "conference_empty_before_senior" });
    }
  } catch (error) {
    logError("conference-status failed", error);
  }
  return ok();
};
