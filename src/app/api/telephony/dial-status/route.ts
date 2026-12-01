import type { NextRequest } from "next/server";

import { isTerminalDialState, parseDialStatus, readStatusRequest } from "@/lib/call-status-events";
import { applyHangupEvent, findTeardownSession } from "@/lib/call-teardown";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";

/**
 * `/api/telephony/dial-status` receives REST `dial` status callbacks
 * (`calling.call.state`, `params.call_state` = ringing | answered | ended) for the
 * Senior_Leg and Family_Legs (task 6.6, Req 5.3, 5.4, 5.8, 5.12, 10.7).
 *
 * Senior_Leg:
 *  - answered: sets `seniorLegAnswered` (idempotent). This unblocks the Listener
 *    whispers, which treat the Senior as unanswered until then.
 *  - ended (declined, 30 s timeout, failure): goes through the Outcome_Claim and
 *    `resolveHangupOutcome`. Before the join that ends the Caller's call with
 *    `senior_no_answer`; after the join it ends every leg (`connected`).
 * Family legs and ringing events are acknowledged and ignored.
 *
 * Auth: Webhook_Token required; `X-Signalwire-Signature` verified only when present.
 * Duplicates are harmless: the answered write is idempotent and a repeated terminal
 * event loses the claim.
 */

const ok = (): Response => Response.json({ ok: true }, { status: 200 });

export const POST = async (request: NextRequest): Promise<Response> => {
  const parsed = await readStatusRequest(request);
  if ("error" in parsed) return parsed.error;

  const event = parseDialStatus(parsed.body);
  if (!event.callId || !event.state) return ok();

  try {
    const session = await findTeardownSession({ callId: event.callId, conferenceName: null });
    if (!session) return ok();

    if (event.callId === session.seniorLegId) {
      if (event.state === "answered") {
        await prisma.callSession.updateMany({
          where: { id: session.id, seniorLegAnswered: false },
          data: { seniorLegAnswered: true },
        });
      } else if (isTerminalDialState(event.state)) {
        await applyHangupEvent(session, { type: "senior_leg_ended" });
      }
    } else if (event.callId === session.inboundCallId && isTerminalDialState(event.state)) {
      await applyHangupEvent(session, { type: "caller_leg_ended" });
    }
  } catch (error) {
    logError("dial-status failed", error);
  }
  return ok();
};
