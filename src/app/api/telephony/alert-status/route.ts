import type { NextRequest } from "next/server";

import { parseDialStatus, readStatusRequest } from "@/lib/call-status-events";
import { releaseAlertCallSlot } from "@/lib/call-session";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";

/**
 * `/api/telephony/alert-status` receives REST `dial` status callbacks for the
 * Alert_Call leg (`calling.call.state`, `params.call_state`; task 6.7, Req 11.5a, 11.9, 13.5).
 *
 * LIVE FINDING: while this route returned 404, SignalWire retried callbacks for the
 * same `call_id` repeatedly and out of order (ringing, answered, ended). The last
 * applied state per `call_id` is kept in the ProcessedToolCall ledger (no schema
 * change), and a state is applied only when it ranks above it
 * (created < ringing < answered < ended). Duplicates, older states and anything
 * after `ended` change nothing. The route always answers 200 once past auth/body checks.
 *
 * Claim release: a `failed` state for a leg that never reached `ringing` means the
 * dial did not get going, so the Alert_Call claim is released (Req 11.5a). The dial
 * REST failure itself is released in `listener-tools.ts`.
 *
 * The press-1 flow that follows an answered leg is UNVERIFIED on a real call (Req 11.3b).
 */

const ok = (): Response => Response.json({ ok: true }, { status: 200 });

const STATE_RANK: Readonly<Record<string, number>> = {
  created: 0,
  ringing: 1,
  answered: 2,
  ended: 3,
};

/** Terminal states that are not `ended` rank with `ended`. */
const TERMINAL_STATES: ReadonlySet<string> = new Set([
  "failed",
  "busy",
  "no-answer",
  "noanswer",
  "canceled",
  "cancelled",
  "declined",
]);

const rankOf = (state: string): number | null => {
  if (state in STATE_RANK) return STATE_RANK[state];
  return TERMINAL_STATES.has(state) ? STATE_RANK.ended : null;
};

const ledgerKey = (callId: string): string => `alert-leg:${callId}`;

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";

/**
 * Stores `state` when it outranks the stored one. Returns the previous stored state
 * when applied (null when none), or `undefined` when ignored. Atomic: a first state
 * is a unique insert, later ones a conditional update on the lower-ranked states.
 */
const applyState = async (
  sessionId: string,
  callId: string,
  state: string,
  rank: number,
): Promise<{ previous: string | null } | undefined> => {
  const dedupeKey = ledgerKey(callId);
  try {
    await prisma.processedToolCall.create({
      data: { callSessionId: sessionId, dedupeKey, responseJson: state },
    });
    return { previous: null };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
  const lower = Object.keys(STATE_RANK).filter((name) => STATE_RANK[name] < rank);
  const stored = await prisma.processedToolCall.findUnique({
    where: { callSessionId_dedupeKey: { callSessionId: sessionId, dedupeKey } },
    select: { responseJson: true },
  });
  const result = await prisma.processedToolCall.updateMany({
    where: { callSessionId: sessionId, dedupeKey, responseJson: { in: lower } },
    data: { responseJson: state },
  });
  return result.count === 1 ? { previous: stored?.responseJson ?? null } : undefined;
};

export const POST = async (request: NextRequest): Promise<Response> => {
  const parsed = await readStatusRequest(request);
  if ("error" in parsed) return parsed.error;

  const event = parseDialStatus(parsed.body);
  const rank = event.state ? rankOf(event.state) : null;
  if (!event.callId || !event.state || rank === null) return ok();

  try {
    const sessionId = request.nextUrl.searchParams.get("session");
    const session = sessionId
      ? await prisma.callSession.findUnique({ where: { id: sessionId }, select: { id: true } })
      : await prisma.callSession.findFirst({
          where: { familyLegIds: { has: event.callId } },
          select: { id: true },
        });
    if (!session) return ok();

    const applied = await applyState(session.id, event.callId, event.state, rank);
    if (applied && event.state === "failed" && (applied.previous === null || applied.previous === "created")) {
      await releaseAlertCallSlot(session.id);
    }
  } catch (error) {
    logError("alert-status failed", error);
  }
  return ok();
};
