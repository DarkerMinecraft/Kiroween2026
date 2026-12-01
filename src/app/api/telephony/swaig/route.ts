import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { claimOutcome } from "@/lib/call-session";
import { CALL_OUTCOMES } from "@/lib/constants";
import { AI_SUMMARY_PROMPT_TEXT } from "@/lib/listener-prompt";
import { handleListenerTool, isListenerTool } from "@/lib/listener-tools";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";
import { deriveSubscriptionState, isForwardingActive } from "@/lib/screening";
import { dialCall, endCall } from "@/lib/signalwire";
import {
  dialStatusUrl,
  sidecarCallbackUrl,
  swaigWebhookUrl,
} from "@/lib/telephony-urls";
import {
  buildConnectTransferSwml,
  buildSeniorDialSwml,
  buildSidecarInstruction,
} from "@/lib/swml";
import { verifyWebhookToken } from "@/lib/webhook-auth";

/**
 * `/api/telephony/swaig` - the single endpoint for SWAIG function webhooks.
 *
 * Handles the Screener's `connect_call` (task 6.2) and the Listener tools
 * `warn_senior`, `reply_to_senior` and `add_family` (task 6.4, in
 * `@/lib/listener-tools`). Every other function name gets an empty SWAIG response.
 *
 * Trust rules (Req 4.6, 13.1, 13.5, 13.6):
 *  - The Webhook_Token is required; a bad token is a 401 with no action.
 *  - The call is identified only by top-level `call_id` (fallback `channel_data.call_id`).
 *  - The Senior comes from the `senior` query parameter of the webhook URL, which
 *    our own SWML builds. Nothing in the AI-supplied `argument` is ever read.
 */

/** Seconds the Senior_Leg rings before the dial gives up (Req 5.1). */
const SENIOR_DIAL_TIMEOUT_SECONDS = 30;

/** Empty SWAIG response: no spoken text, no action. */
const emptySwaigResponse = (): Response => Response.json({});

/** SWAIG response that ends the Caller's call. */
const hangupSwaigResponse = (): Response =>
  Response.json({ response: "Goodbye.", action: [{ hangup: true }] });

/** Parses the request body as a JSON object, or returns `null`. */
const parseBody = async (request: NextRequest): Promise<Record<string, unknown> | null> => {
  const rawBody = await request.text().catch(() => "");
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
};

/**
 * Reads the call identity: top-level `call_id` (the real SWAIG shape), falling
 * back to `channel_data.call_id` only when the top-level value is missing.
 */
const readCallId = (body: Record<string, unknown>): string | null => {
  if (typeof body.call_id === "string" && body.call_id.length > 0) return body.call_id;
  const channelData = body.channel_data;
  if (!channelData || typeof channelData !== "object") return null;
  const callId = (channelData as Record<string, unknown>).call_id;
  return typeof callId === "string" && callId.length > 0 ? callId : null;
};

/** True for a Prisma unique-constraint violation. */
const isUniqueViolation = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";

const handleConnectCall = async (seniorId: string, callId: string): Promise<Response> => {
  // A repeated delivery for the same call must not create a second Conference or dial again.
  const existing = await prisma.callSession.findUnique({
    where: { inboundCallId: callId },
    select: { id: true },
  });
  if (existing) return emptySwaigResponse();

  const senior = await prisma.seniorProfile.findUnique({
    where: { id: seniorId },
    include: {
      protectionNumber: true,
      consent: true,
      subscription: true,
      partnerMembership: { include: { partner: { include: { subscription: true } } } },
      knownContacts: { where: { isFamily: true } },
    },
  });

  // Unknown Senior, or the gate is inactive: end the call, create no Conference (Req 4.5).
  const hasValidConsent = senior?.consent != null && !senior.consent.withdrawn;
  if (
    !senior ||
    !senior.protectionNumber ||
    !isForwardingActive({
      hasValidConsent,
      subscriptionState: deriveSubscriptionState(senior),
    })
  ) {
    return hangupSwaigResponse();
  }

  const sessionId = randomUUID();
  const conferenceName = `op-${sessionId}`;

  try {
    await prisma.callSession.create({
      data: { id: sessionId, seniorId: senior.id, conferenceName, inboundCallId: callId },
    });
  } catch (error) {
    // A concurrent duplicate won the unique inboundCallId; it owns the dial.
    if (isUniqueViolation(error)) return emptySwaigResponse();
    throw error;
  }

  // Dial the Senior_Leg before replying so a failed dial can end the Caller's call (Req 5.8).
  let seniorLegId: string;
  try {
    ({ callId: seniorLegId } = await dialCall({
      from: senior.protectionNumber.e164Number,
      to: senior.protectionNumber.personalNumber,
      swml: buildSeniorDialSwml(conferenceName),
      statusUrl: dialStatusUrl(),
      statusEvents: ["ringing", "answered", "ended"],
      timeoutSeconds: SENIOR_DIAL_TIMEOUT_SECONDS,
    }));
  } catch (error) {
    logError("connect_call: senior dial failed", error);
    await claimOutcome(sessionId, CALL_OUTCOMES.seniorNoAnswer).catch((claimError) =>
      logError("connect_call: outcome claim failed", claimError),
    );
    await endCall(callId).catch((endError) => logError("connect_call: end caller failed", endError));
    return hangupSwaigResponse();
  }

  try {
    await prisma.callSession.update({ where: { id: sessionId }, data: { seniorLegId } });
  } catch (error) {
    logError("connect_call: storing senior leg id failed", error);
  }

  const hints = [
    "Operator",
    ...senior.knownContacts.flatMap((contact) => (contact.displayName ? [contact.displayName] : [])),
  ];
  const sidecar = buildSidecarInstruction({
    hints,
    webHookUrl: swaigWebhookUrl(),
    summaryPromptText: AI_SUMMARY_PROMPT_TEXT,
    callbackUrl: sidecarCallbackUrl(),
  });

  return Response.json(buildConnectTransferSwml({ conferenceName, sidecar }));
};

export const POST = async (request: NextRequest): Promise<Response> => {
  if (!verifyWebhookToken(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await parseBody(request);
  if (!body || typeof body.function !== "string") {
    return Response.json({ error: "Bad Request" }, { status: 400 });
  }

  if (isListenerTool(body.function)) {
    const listenerCallId = readCallId(body);
    if (!listenerCallId) return emptySwaigResponse();
    try {
      return await handleListenerTool(body.function, body, listenerCallId);
    } catch (error) {
      logError(`${body.function} failed`, error);
      return Response.json({ response: "I couldn't do that right now." });
    }
  }

  // Any other function name gets an empty reply.
  if (body.function !== "connect_call") return emptySwaigResponse();

  const callId = readCallId(body);
  const seniorId = request.nextUrl.searchParams.get("senior");
  if (!callId || !seniorId) {
    return Response.json({ error: "Bad Request" }, { status: 400 });
  }

  try {
    return await handleConnectCall(seniorId, callId);
  } catch (error) {
    logError("connect_call failed", error);
    return hangupSwaigResponse();
  }
};
