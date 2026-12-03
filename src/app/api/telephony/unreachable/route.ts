import type { NextRequest } from "next/server";

import { CALL_DISPOSITIONS, CALL_OUTCOMES } from "@/lib/constants";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";
import { buildSeniorUnavailableSwml } from "@/lib/swml";
import {
  SIGNALWIRE_SIGNATURE_HEADER,
  verifySignalwireSignature,
  verifyWebhookToken,
} from "@/lib/webhook-auth";

/**
 * `/api/telephony/unreachable` — SignalWire fetches this when the Senior's
 * personal number did not answer a direct-dialed Saved_Contact call.
 *
 * Marks the Call_Record (only while still a connected known_contact call) as
 * `senior_no_answer` / `declined`, then always answers with the neutral
 * "unavailable" SWML so the Caller learns nothing about whether the Senior
 * is home.
 */

const unavailableResponse = (): Response =>
  new Response(JSON.stringify(buildSeniorUnavailableSwml()), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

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

  const recordId = request.nextUrl.searchParams.get("record");

  if (recordId) {
    try {
      await prisma.callRecord.updateMany({
        where: {
          id: recordId,
          disposition: CALL_DISPOSITIONS.connected,
          screeningOutcome: "known_contact",
        },
        data: {
          endedAt: new Date(),
          screeningOutcome: CALL_OUTCOMES.seniorNoAnswer,
          disposition: CALL_DISPOSITIONS.declined,
        },
      });
    } catch (error) {
      logError("unreachable webhook failed", error);
    }
  }

  return unavailableResponse();
};
