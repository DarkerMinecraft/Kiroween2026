import type { NextRequest } from "next/server";

import {
  SIGNALWIRE_SIGNATURE_HEADER,
  verifySignalwireSignature,
  verifyWebhookToken,
} from "@/lib/webhook-auth";
import { decideInboundRoute, INBOUND_ROUTES } from "@/lib/inbound-routing";
import { CALL_DISPOSITIONS, CALL_OUTCOMES } from "@/lib/constants";
import { logError } from "@/lib/log-redaction";
import type { DefaultRegion } from "@/lib/phone";
import { prisma } from "@/lib/prisma";
import { deriveSubscriptionState, isForwardingActive } from "@/lib/screening";
import {
  buildForwardingInactiveSwml,
  buildKnownContactConnectSwml,
  buildLoopCallSwml,
  buildSeniorUnavailableSwml,
  SAVED_CONTACT_CALLER_ID_MODE,
  buildUnknownCallerScreeningSwml,
  type SwmlDocument,
} from "@/lib/swml";
import { reportUrl, swaigWebhookUrl, unreachableUrl } from "@/lib/telephony-urls";

/**
 * `/api/telephony/inbound` — the SWML entry point SignalWire fetches for every
 * inbound call to a Protection_Number.
 *
 * The POST handler:
 *  1. Validates a shared-secret token on the webhook URL (Req 4.5).
 *  2. Resolves the Senior by the dialed Protection_Number; an unknown number
 *     hangs up.
 *  3. Applies the forwarding gate (`isForwardingActive`); when inactive it logs
 *     a "not forwarded" Call_Record and returns a hangup SWML (Req 6.3).
 *  4. Normalizes the caller number; on failure the caller is treated as Unknown
 *     and a normalization-failure indication is recorded (Req 11.3, 11.4).
 *  5. Returns the known-contact connect SWML on an exact match, stamping the
 *     display name into the Call_Record (Req 5.4, 5.7).
 *  6. Otherwise returns the unknown-caller AI screening SWML whose summary posts
 *     back to `/api/telephony/report` (Req 6.1).
 *
 * The handler is unauthenticated by session (SignalWire is the caller) and is
 * guarded solely by the shared-secret token plus resolution by the dialed
 * number.
 */

/** Default region applied when a caller number omits a country code (Req 11.2). */
const DEFAULT_REGION_FALLBACK: DefaultRegion = "US";

/** The parsed, provider-agnostic shape of an inbound SignalWire call webhook. */
interface InboundCall {
  /** The Protection_Number that was dialed (`call.to`). */
  readonly to: string | null;
  /** The raw Caller_Number as presented (`call.from_number`). */
  readonly from: string | null;
  /** The provider call id, forwarded to the report endpoint when present. */
  readonly callId: string | null;
}

/** JSON helper that returns an SWML document with the SWML content type. */
const swmlResponse = (document: SwmlDocument): Response =>
  Response.json(document);

/** Reads a string field from a loosely typed record, ignoring non-strings. */
const readString = (source: Record<string, unknown>, key: string): string | null => {
  const value = source[key];
  return typeof value === "string" && value.length > 0 ? value : null;
};

/**
 * Parses the raw inbound webhook body into an {@link InboundCall}, accepting
 * JSON and `application/x-www-form-urlencoded` bodies and both the nested
 * (`call.to`, `call.from_number`) and flat (`to`, `from`) field shapes
 * SignalWire may send. Returns `null` when the body is not an object (Req 13.9).
 */
const parseInboundCall = (rawBody: string, contentType: string): InboundCall | null => {
  let payload: Record<string, unknown>;
  if (contentType.includes("application/json") || rawBody.trimStart().startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      payload = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  } else {
    if (rawBody.trim().length === 0) return null;
    payload = Object.fromEntries(new URLSearchParams(rawBody).entries());
  }

  const call =
    payload.call && typeof payload.call === "object"
      ? (payload.call as Record<string, unknown>)
      : {};

  const to = readString(call, "to") ?? readString(payload, "to");
  const from =
    readString(call, "from_number") ??
    readString(call, "from") ??
    readString(payload, "from_number") ??
    readString(payload, "from") ??
    readString(payload, "Caller");

  const callId =
    readString(call, "call_id") ??
    readString(call, "id") ??
    readString(payload, "call_id") ??
    readString(payload, "CallSid");

  return { to, from, callId };
};

/** Builds the post-prompt URL from APP_BASE_URL (never from the request) with token, senior and call params. */
const buildPostPromptUrl = (seniorId: string, callId: string | null): string =>
  reportUrl(seniorId, callId);

/** SWML that ends the call without dialing anyone (Blocked_Number, Req 1.4). */
const buildBlockedSwml = (): SwmlDocument => ({
  version: "1.0.0",
  sections: { main: [{ hangup: {} }] },
});

export const POST = async (request: NextRequest): Promise<Response> => {
  if (!verifyWebhookToken(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawBody = await request.text().catch(() => "");

  // Verify the SignalWire signature whenever the header is present (Req 13.7, 13.8).
  if (
    request.headers.has(SIGNALWIRE_SIGNATURE_HEADER) &&
    !verifySignalwireSignature(request, rawBody)
  ) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const call = parseInboundCall(rawBody, request.headers.get("content-type") ?? "");
  if (!call) {
    return Response.json({ error: "Bad Request" }, { status: 400 });
  }

  // Without a dialed number we cannot resolve a Senior; end the call.
  if (!call.to) {
    return swmlResponse(buildForwardingInactiveSwml());
  }

  try {
    return await handleInboundCall(request, call);
  } catch (error) {
    // Database failure: answer, play a short notice, hang up (Req 19.2).
    logError("inbound webhook failed", error);
    return swmlResponse(buildForwardingInactiveSwml());
  }
};

const handleInboundCall = async (
  request: NextRequest,
  call: InboundCall,
): Promise<Response> => {
  const senior = await prisma.seniorProfile.findFirst({
    where: { protectionNumber: { e164Number: call.to as string } },
    include: {
      protectionNumber: true,
      knownContacts: true,
      blockedNumbers: true,
      consent: true,
      subscription: true,
      partnerMembership: { include: { partner: { include: { subscription: true } } } },
    },
  });

  // Unknown Protection_Number: nothing to forward to, hang up.
  if (!senior || !senior.protectionNumber) {
    return swmlResponse(buildForwardingInactiveSwml());
  }

  const startedAt = new Date();

  const hasValidConsent = senior.consent !== null && !senior.consent.withdrawn;
  const subscriptionState = deriveSubscriptionState(senior);

  // Forwarding gate: inactive -> record a "not forwarded" call and hang up.
  if (!isForwardingActive({ hasValidConsent, subscriptionState })) {
    await prisma.callRecord.create({
      data: {
        seniorId: senior.id,
        callerNumber: call.from ?? "",
        startedAt,
        screeningOutcome: "not_forwarded",
        disposition: CALL_DISPOSITIONS.notForwarded,
      },
    });
    return swmlResponse(buildForwardingInactiveSwml());
  }

  // Classify: Blocked wins over Saved; failed normalization is Unknown (Req 1.5, 1.8).
  const defaultRegion = (process.env.DEFAULT_PHONE_REGION as DefaultRegion) || DEFAULT_REGION_FALLBACK;
  const rawCaller = call.from ?? "";
  const decision = decideInboundRoute({
    rawCaller,
    personalNumber: senior.protectionNumber.personalNumber,
    gateActive: true,
    defaultRegion,
    blockedNumbers: senior.blockedNumbers ?? [],
    savedContacts: senior.knownContacts,
  });

  if (decision.route === INBOUND_ROUTES.personalNumberMissing) {
    // No usable Personal_Number: nobody to dial. Record and tell the caller.
    await prisma.callRecord.create({
      data: {
        seniorId: senior.id,
        callerNumber: rawCaller,
        startedAt,
        endedAt: new Date(),
        screeningOutcome: CALL_OUTCOMES.seniorNoAnswer,
        disposition: CALL_DISPOSITIONS.declined,
      },
    });
    return swmlResponse(buildSeniorUnavailableSwml());
  }

  if (decision.route === INBOUND_ROUTES.loop) {
    await prisma.callRecord.create({
      data: {
        seniorId: senior.id,
        callerNumber: decision.callerE164,
        startedAt,
        endedAt: new Date(),
        screeningOutcome: CALL_OUTCOMES.blocked,
        disposition: CALL_OUTCOMES.blocked,
      },
    });
    return swmlResponse(buildLoopCallSwml());
  }

  if (decision.route === INBOUND_ROUTES.blocked) {
    await prisma.callRecord.create({
      data: {
        seniorId: senior.id,
        callerNumber: decision.callerE164,
        startedAt,
        endedAt: new Date(),
        screeningOutcome: CALL_OUTCOMES.blocked,
        disposition: CALL_OUTCOMES.blocked,
      },
    });
    return swmlResponse(buildBlockedSwml());
  }

  if (decision.route === INBOUND_ROUTES.saved) {
    // Saved_Contact => connect straight through (Req 1.2, 1.3).
    const record = await prisma.callRecord.create({
      data: {
        seniorId: senior.id,
        callerNumber: decision.callerE164,
        knownContactName: decision.contact.displayName ?? null,
        startedAt,
        screeningOutcome: "known_contact",
        disposition: CALL_DISPOSITIONS.connected,
      },
    });
    return swmlResponse(
      buildKnownContactConnectSwml({
        personalNumberE164: senior.protectionNumber.personalNumber,
        callerIdE164:
          SAVED_CONTACT_CALLER_ID_MODE === "caller"
            ? decision.callerE164
            : senior.protectionNumber.e164Number,
        unreachableUrl: unreachableUrl(record.id),
      }),
    );
  }

  if (decision.route !== INBOUND_ROUTES.unknown) {
    // gate_inactive / senior_unknown cannot occur here; fail safe.
    return swmlResponse(buildForwardingInactiveSwml());
  }
  const classification = decision.classification;

  // Unknown caller: hand to the AI screener. The report handler writes the
  // screened Call_Record, so only a normalization failure is recorded here,
  // preserving the raw number (Req 1.7, 1.8).
  if (classification.normalizationFailed) {
    await prisma.callRecord.create({
      data: {
        seniorId: senior.id,
        callerNumber: rawCaller,
        rawCallerNumber: classification.rawNumber,
        normalizationFailed: true,
        startedAt,
        screeningOutcome: "screening",
        disposition: CALL_DISPOSITIONS.unscreened,
      },
    });
  }

  const postPromptUrl = buildPostPromptUrl(senior.id, call.callId);
  return swmlResponse(buildUnknownCallerScreeningSwml({ postPromptUrl, connectCallUrl: swaigWebhookUrl(senior.id) }));
};
