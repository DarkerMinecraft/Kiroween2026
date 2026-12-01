import type { NextRequest } from "next/server";

import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";
import { buildAlertJoinSwml, buildCallEndedSwml, type SwmlDocument } from "@/lib/swml";
import {
  SIGNALWIRE_SIGNATURE_HEADER,
  verifySignalwireSignature,
  verifyWebhookToken,
} from "@/lib/webhook-auth";

/**
 * `/api/telephony/alert-join` is the `transfer.dest` of the Alert_Call, reached only
 * when the Primary_Family_Contact presses 1 (task 6.7, Req 11.3a, 11.7, 13.5, 13.6).
 *
 * UNVERIFIED: the press-1 flow (prompt, switch, transfer, join) has not run on a real
 * call (Req 11.3b). The request body shape (`call.call_id`) is assumed from the other
 * SWML webhooks, so a missing call id still joins the leg and only skips storing it.
 *
 * The Webhook_Token is required: the `?session=` id alone is never trusted (Req 13.5, 13.6).
 * A live session gets the Conference join (with the status callback) and the leg id is
 * stored as a Family_Leg id. An ended or unknown session hears "The call has ended."
 * and is hung up (Req 11.7).
 */

const swml = (document: SwmlDocument): Response => Response.json(document);

const readCallId = (rawBody: string): string | null => {
  try {
    const body: unknown = JSON.parse(rawBody);
    if (typeof body !== "object" || body === null) return null;
    const record = body as Record<string, unknown>;
    const call = typeof record.call === "object" && record.call !== null ? (record.call as Record<string, unknown>) : {};
    for (const value of [call.call_id, call.id, record.call_id]) {
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  } catch {
    // Not JSON: no call id.
  }
  return null;
};

export const POST = async (request: NextRequest): Promise<Response> => {
  if (!verifyWebhookToken(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const rawBody = await request.text().catch(() => "");
  if (
    request.headers.has(SIGNALWIRE_SIGNATURE_HEADER) &&
    !verifySignalwireSignature(request, rawBody)
  ) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sessionId = request.nextUrl.searchParams.get("session");
  try {
    const session = sessionId
      ? await prisma.callSession.findUnique({
          where: { id: sessionId },
          select: { id: true, conferenceName: true, outcome: true, endedAt: true },
        })
      : null;
    if (!session || session.outcome !== null || session.endedAt !== null) {
      return swml(buildCallEndedSwml());
    }

    const callId = readCallId(rawBody);
    if (callId) {
      await prisma.callSession
        .updateMany({
          where: { id: session.id, NOT: { familyLegIds: { has: callId } } },
          data: { familyLegIds: { push: callId } },
        })
        .catch((error) => logError("storing alert leg id failed", error));
    }
    return swml(buildAlertJoinSwml(session.conferenceName));
  } catch (error) {
    logError("alert-join failed", error);
    return swml(buildCallEndedSwml());
  }
};
