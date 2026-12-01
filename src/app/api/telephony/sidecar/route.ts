import type { NextRequest } from "next/server";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";
import {
  SIGNALWIRE_SIGNATURE_HEADER,
  verifySignalwireSignature,
  verifyWebhookToken,
} from "@/lib/webhook-auth";

/**
 * `/api/telephony/sidecar` receives `ai_sidecar` callbacks. Only the end-of-call
 * summary is stored (Req 14.2): a POST with no `type` and a `conversation_summary`.
 * Lifecycle events (`start`, `final`, any request with a `type`) are acknowledged
 * and ignored.
 *
 * ASSUMPTION (the real callback shape has not been observed yet):
 *  - `conversation_summary` may be a top-level string or nested inside an object
 *    (e.g. `data`, `payload`, `post_prompt_data`); the first string found within
 *    a few levels is used.
 *  - The call id is read the same way as the SWAIG route: top-level `call_id`,
 *    falling back to `channel_data.call_id`, and also `call.call_id`. It is
 *    matched against the Call_Session's Caller leg (`inboundCallId`), or its
 *    Senior or Family leg ids, and the summary is stored on the CallReport of
 *    that session's CallRecord.
 * Revisit this once a real callback has been captured in a live test.
 *
 * Auth: the Webhook_Token is required. `X-Signalwire-Signature` is verified only
 * when the header is present, as the inbound route does. The token and full URL
 * are never logged.
 *
 * Any request that cannot be matched returns HTTP 200 and stores nothing (Req 14.8).
 */

/** Upper bound on the stored summary length. */
const MAX_SUMMARY_LENGTH = 10_000;

/** Nesting levels searched for `conversation_summary`. */
const MAX_SEARCH_DEPTH = 3;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const nonEmptyString = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value : null;

/** Finds `conversation_summary` at the top level or nested up to {@link MAX_SEARCH_DEPTH}. */
const findSummary = (node: unknown, depth = 0): string | null => {
  if (!isRecord(node) || depth > MAX_SEARCH_DEPTH) return null;
  const direct = nonEmptyString(node.conversation_summary);
  if (direct) return direct.trim();
  for (const value of Object.values(node)) {
    const nested = findSummary(value, depth + 1);
    if (nested) return nested;
  }
  return null;
};

/** Reads the call id: top-level `call_id`, then `channel_data.call_id`, then `call.call_id`. */
const readCallId = (body: Record<string, unknown>): string | null => {
  const topLevel = nonEmptyString(body.call_id);
  if (topLevel) return topLevel;
  for (const key of ["channel_data", "call"]) {
    const nested = body[key];
    if (isRecord(nested)) {
      const id = nonEmptyString(nested.call_id);
      if (id) return id;
    }
  }
  return null;
};

const ok = (): Response => Response.json({ ok: true }, { status: 200 });

export const POST = async (request: NextRequest): Promise<Response> => {
  if (!verifyWebhookToken(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawBody = await request.text();

  if (
    request.headers.has(SIGNALWIRE_SIGNATURE_HEADER) &&
    !verifySignalwireSignature(request, rawBody)
  ) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (isRecord(parsed)) body = parsed;
  } catch {
    return ok();
  }

  // Lifecycle events carry a `type`; only the summary callback has none (Req 14.2).
  if (body.type !== undefined && body.type !== null && body.type !== "") return ok();

  const summary = findSummary(body);
  const callId = readCallId(body);
  if (!summary || !callId) return ok();

  try {
    const session = await prisma.callSession.findFirst({
      where: {
        OR: [{ inboundCallId: callId }, { seniorLegId: callId }, { familyLegIds: { has: callId } }],
      },
      select: { callRecordId: true },
    });
    if (!session?.callRecordId) return ok();

    await prisma.callReport.updateMany({
      where: { callRecordId: session.callRecordId },
      data: { reasonText: summary.slice(0, MAX_SUMMARY_LENGTH) },
    });
  } catch (error) {
    logError("sidecar summary store failed", error);
  }

  return ok();
};
