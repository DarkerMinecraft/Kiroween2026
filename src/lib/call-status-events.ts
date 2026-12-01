/**
 * Tolerant parsers for SignalWire status callbacks (task 6.6).
 *
 * Observed live: dial status is `{ event_type: "calling.call.state",
 * params: { call_id, call_state } }` and conference status is
 * `{ event_type: "calling.conference", params: { status, call_id, size, ... } }`.
 * Fields not yet seen on a real call (conference name, participant id under a
 * different key) are read from a few likely places.
 */

import {
  SIGNALWIRE_SIGNATURE_HEADER,
  verifySignalwireSignature,
  verifyWebhookToken,
} from "@/lib/webhook-auth";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Shared request gate for the status routes: 401 on a bad token or a present but
 * invalid `X-Signalwire-Signature`, 400 on a body that is not a JSON object.
 * Returns the parsed body, or the error response to send.
 */
export const readStatusRequest = async (
  request: Request,
): Promise<{ body: Record<string, unknown> } | { error: Response }> => {
  if (!verifyWebhookToken(request)) {
    return { error: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const rawBody = await request.text().catch(() => "");
  if (
    request.headers.has(SIGNALWIRE_SIGNATURE_HEADER) &&
    !verifySignalwireSignature(request, rawBody)
  ) {
    return { error: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (isRecord(parsed)) return { body: parsed };
  } catch {
    // fall through
  }
  return { error: Response.json({ error: "Bad Request" }, { status: 400 }) };
};

const str = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

const firstString = (...values: unknown[]): string | null => {
  for (const value of values) {
    const found = str(value);
    if (found) return found;
  }
  return null;
};

const toSize = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
};

/** `params` when present, else the body itself. */
const paramsOf = (body: Record<string, unknown>): Record<string, unknown> =>
  isRecord(body.params) ? body.params : body;

export interface DialStatusEvent {
  readonly callId: string | null;
  /** Lower-case `call_state`, or null. */
  readonly state: string | null;
}

export const parseDialStatus = (body: Record<string, unknown>): DialStatusEvent => {
  const params = paramsOf(body);
  return {
    callId: firstString(params.call_id, params.id, body.call_id),
    state: (firstString(params.call_state, params.state, body.call_state) ?? "").toLowerCase() || null,
  };
};

/** `call_state` values that mean the leg is over (hang-up, decline, timeout, failure). */
const TERMINAL_DIAL_STATES: ReadonlySet<string> = new Set([
  "ended",
  "failed",
  "busy",
  "no-answer",
  "noanswer",
  "canceled",
  "cancelled",
  "declined",
]);

export const isTerminalDialState = (state: string | null): boolean =>
  state !== null && TERMINAL_DIAL_STATES.has(state);

export interface ConferenceStatusEvent {
  /** Lower-case `params.status`, or null. */
  readonly status: string | null;
  /** The participant's call id, or null. */
  readonly callId: string | null;
  readonly conferenceName: string | null;
  readonly size: number | null;
}

export const parseConferenceStatus = (body: Record<string, unknown>): ConferenceStatusEvent => {
  const params = paramsOf(body);
  const participant = isRecord(params.participant) ? params.participant : {};
  const conference = isRecord(params.conference) ? params.conference : {};
  return {
    status: (firstString(params.status, params.event, body.status) ?? "").toLowerCase() || null,
    callId: firstString(params.call_id, params.participant_call_id, participant.call_id, body.call_id),
    conferenceName: firstString(
      params.conference_name,
      params.name,
      params.friendly_name,
      conference.name,
      conference.friendly_name,
    ),
    size: toSize(params.size ?? params.participants_count ?? params.participant_count),
  };
};
