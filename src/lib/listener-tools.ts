import { createHash, randomUUID } from "node:crypto";

import { after } from "next/server";

import { FAMILY_DIAL_OUTCOMES, resolveFamilyDialTargets } from "@/lib/add-family";
import {
  claimAlertCallSlot,
  claimReplyCooldown,
  claimWarnSeniorCooldown,
  markWhisperBusyUntil,
  releaseAlertCallSlot,
  rollbackReplyCooldown,
  rollbackWarnSeniorCooldown,
} from "@/lib/call-session";
import { LISTENER_TOOLS, WHISPER_BUSY, WHISPER_COOLDOWN_MS } from "@/lib/constants";
import { logError } from "@/lib/log-redaction";
import { prisma } from "@/lib/prisma";
import { loadEscalationTarget } from "@/lib/escalation";
import { buildReplyWhisper } from "@/lib/safety-filter";
import { dialCall, playWhisper } from "@/lib/signalwire";
import { buildAlertCallSwml, buildFamilyDialSwml } from "@/lib/swml";
import { alertJoinUrl, alertStatusUrl, dialStatusUrl } from "@/lib/telephony-urls";
import {
  buildWarningWhisper,
  normalizeRiskScore,
  countWords,
  parseGoingAlong,
  redFlagSentenceFor,
  resolveWarningParts,
} from "@/lib/whisper";

/**
 * Listener tool handlers for `/api/telephony/swaig` (task 6.4).
 *
 * Rules enforced here:
 *  - The call is identified by the call id only. Any Senior id in the AI
 *    arguments is never read (Req 13.1, 4.6).
 *  - No whisper is played, and no cooldown is claimed, until the Senior_Leg has
 *    answered (`seniorLegAnswered`). Before that the Caller is still on hold and
 *    the Senior's phone is ringing, so a whisper would reach nobody.
 *  - Every SignalWire REST call is capped so the SWAIG reply returns within the
 *    3 second budget (Req 19.1).
 */

/** Per REST call cap, leaving headroom inside the 3 second SWAIG budget. */
const REST_TIMEOUT_MS = 2_000;
/** Width of the best-effort duplicate-delivery window (Req 13.10, 19.4). */
const DEDUPE_BUCKET_MS = 5_000;
/** Seconds a Family_Leg or Alert_Call rings before the dial gives up. */
const OUTBOUND_DIAL_TIMEOUT_SECONDS = 30;
/** Prefix of ledger rows that remember a Family_Contact dialed in this session. */
const FAMILY_MARKER_PREFIX = "family:";

export const SKIPPED_NOT_ANSWERED = "The senior has not answered yet, so nothing was played.";
export const SKIPPED_NO_LEG = "The senior's call leg is not ready yet, so nothing was played.";
export const WARNING_SKIPPED_COOLDOWN = "Warning skipped: one was played a few seconds ago.";
export const REPLY_SKIPPED_COOLDOWN = "Reply skipped: one was played a few seconds ago.";
export const WARNING_SKIPPED_BUSY = "Warning skipped: another whisper is still playing.";
export const REPLY_SKIPPED_BUSY = "Reply skipped: another whisper is still playing.";
export const WARNING_WAITING = "Warning will play as soon as the current whisper ends.";
export const WHISPER_FAILED = "I couldn't do that right now.";

type SwaigReply = Record<string, unknown>;

interface ListenerSession {
  readonly id: string;
  readonly conferenceName: string;
  readonly seniorLegId: string | null;
  readonly seniorLegAnswered: boolean;
  readonly lastWarnAt: Date | null;
  readonly lastReplyAt: Date | null;
  readonly whisperBusyUntil: Date | null;
  readonly senior: {
    readonly id: string;
    readonly user: { readonly name: string };
    readonly protectionNumber: { readonly e164Number: string } | null;
  };
}

const reply = (response: string): SwaigReply => ({ response });

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";

const withTimeout = <T>(work: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("SignalWire request timed out")), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

/** Stable JSON with sorted keys, so argument order never changes the dedupe key. */
const stableStringify = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
};

const dedupeKeyFor = (functionName: string, args: Record<string, unknown>, now: Date): string => {
  const bucket = Math.floor(now.getTime() / DEDUPE_BUCKET_MS);
  const hash = createHash("sha256").update(stableStringify(args)).digest("hex").slice(0, 32);
  return `${functionName}:${hash}:${bucket}`;
};

/** Finds the Call_Session for a call id: the Caller's inbound leg, or a Senior/Family leg id. */
const resolveCallSession = (callId: string): Promise<ListenerSession | null> =>
  prisma.callSession.findFirst({
    where: {
      OR: [{ inboundCallId: callId }, { seniorLegId: callId }, { familyLegIds: { has: callId } }],
    },
    select: {
      id: true,
      conferenceName: true,
      seniorLegId: true,
      seniorLegAnswered: true,
      lastWarnAt: true,
      lastReplyAt: true,
      whisperBusyUntil: true,
      senior: {
        select: {
          id: true,
          user: { select: { name: true } },
          protectionNumber: { select: { e164Number: true } },
        },
      },
    },
  });

/** True only when a whisper may be played to the Senior_Leg right now. */
const canWhisper = (session: ListenerSession): session is ListenerSession & { seniorLegId: string } =>
  session.seniorLegId !== null && session.seniorLegAnswered === true;

const whisperSkipReply = (session: ListenerSession): SwaigReply =>
  reply(session.seniorLegId === null ? SKIPPED_NO_LEG : SKIPPED_NOT_ANSWERED);

const playToSenior = (seniorLegId: string, text: string): Promise<void> =>
  withTimeout(playWhisper({ callId: seniorLegId, text, controlId: randomUUID() }), REST_TIMEOUT_MS);

/** Replaceable in tests. Waits `ms` milliseconds. */
export const whisperTimers = {
  sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** Milliseconds until the whisper now playing should be done; 0 or less when the line is free. */
const busyRemainingMs = (busyUntil: Date | null, now: Date): number =>
  busyUntil == null ? 0 : busyUntil.getTime() - now.getTime();

/**
 * Remembers how long the whisper that just played will take, from its actual
 * word count. A failure here is logged and never fails the whisper.
 */
const recordWhisperBusy = async (sessionId: string, text: string): Promise<void> => {
  const seconds = countWords(text) / WHISPER_BUSY.wordsPerSecond;
  const busyUntil = new Date(Date.now() + seconds * 1_000 + WHISPER_BUSY.paddingMs);
  await markWhisperBusyUntil(sessionId, busyUntil).catch((error) =>
    logError("recording whisper busy time failed", error),
  );
};

/** Stores the FlaggedEvent after the reply is sent (Req 8.6). */
const storeFlaggedEvent = async (
  sessionId: string,
  redFlagSentence: string,
  riskScore: number | null,
): Promise<void> => {
  await prisma.flaggedEvent.create({
    data: { callSessionId: sessionId, redFlagSentence, riskScore },
  });
};

/** Suffix appended to a FlaggedEvent's sentence when no Alert_Call could be placed (Req 7.4). */
export const ALERT_SKIPPED_MARKER = " [alert skipped: no escalation target]";

/**
 * Records on the session's latest FlaggedEvent that the Alert_Call was skipped
 * because there is no Escalation_Target. The schema has no dedicated field, so
 * the marker is appended to the sentence; it is added at most once.
 */
const recordSkippedAlert = async (sessionId: string): Promise<void> => {
  try {
    const event = await prisma.flaggedEvent.findFirst({
      where: { callSessionId: sessionId },
      orderBy: { occurredAt: "desc" },
      select: { id: true, redFlagSentence: true },
    });
    if (!event || event.redFlagSentence.endsWith(ALERT_SKIPPED_MARKER)) return;
    await prisma.flaggedEvent.update({
      where: { id: event.id },
      data: { redFlagSentence: event.redFlagSentence + ALERT_SKIPPED_MARKER },
    });
  } catch (error) {
    logError("recording skipped alert failed", error);
  }
};

/**
 * Places the Alert_Call once per session (Req 11.1, 11.5, 11.5a, 11.6). Only
 * called after a Warning_Whisper was actually played, so it never fires while
 * the Senior has not answered.
 */
const placeAlertCall = async (
  session: ListenerSession,
  redFlagSentence: string,
): Promise<void> => {
  const target = await loadEscalationTarget(session.senior.id);
  if (!target) {
    await recordSkippedAlert(session.id);
    return;
  }
  const from = session.senior.protectionNumber?.e164Number;
  if (!from) return;

  if (!(await claimAlertCallSlot(session.id))) return;

  try {
    await dialCall({
      from,
      to: target,
      swml: buildAlertCallSwml({
        seniorName: session.senior.user.name,
        redFlagSentence: redFlagSentence.replace(/[.!?]+$/, ""),
        alertJoinUrl: alertJoinUrl(session.id),
      }),
      statusUrl: alertStatusUrl(session.id),
      statusEvents: ["ringing", "answered", "ended"],
      timeoutSeconds: OUTBOUND_DIAL_TIMEOUT_SECONDS,
    });
  } catch (error) {
    // The dial was not accepted, so a later Warning_Whisper may try again.
    logError("alert call dial failed", error);
    await releaseAlertCallSlot(session.id).catch((releaseError) =>
      logError("alert call claim release failed", releaseError),
    );
  }
};

type WarnPlayOutcome = "played" | "cooldown" | "failed";

/** Claims the warn cooldown, plays the Warning_Whisper, and records how long it will run. */
const claimAndPlayWarning = async (
  session: ListenerSession & { seniorLegId: string },
  args: Record<string, unknown>,
  now: Date,
  minGapMs: number,
  previous: Date | null,
): Promise<WarnPlayOutcome> => {
  if (!(await claimWarnSeniorCooldown(session.id, now, minGapMs))) return "cooldown";

  const text = buildWarningWhisper(args);
  try {
    await playToSenior(session.seniorLegId, text);
  } catch (error) {
    logError("warn_senior whisper failed", error);
    await rollbackWarnSeniorCooldown(session.id, now, previous).catch((rollbackError) =>
      logError("warn_senior cooldown rollback failed", rollbackError),
    );
    return "failed";
  }
  await recordWhisperBusy(session.id, text);
  return "played";
};

/** Stores the FlaggedEvent and places the Alert_Call, each failure logged on its own. */
const finishWarning = async (
  session: ListenerSession,
  redFlag: string,
  riskScore: number | null,
  played: boolean,
): Promise<void> => {
  await storeFlaggedEvent(session.id, redFlag, riskScore).catch((error) =>
    logError("storing flagged event failed", error),
  );
  if (!played) return;
  await placeAlertCall(session, redFlag).catch((error) => logError("alert call failed", error));
};

/**
 * A going-along warning that arrived while another whisper was playing. Waits
 * until that whisper should be done, then re-checks the session and plays with
 * the going-along cooldown claimed at the moment it actually plays.
 */
const playWarningAfterBusy = async (
  session: ListenerSession,
  args: Record<string, unknown>,
  waitMs: number,
): Promise<boolean> => {
  await whisperTimers.sleep(waitMs);

  const fresh = await prisma.callSession.findUnique({
    where: { id: session.id },
    select: {
      seniorLegId: true,
      seniorLegAnswered: true,
      endedAt: true,
      lastWarnAt: true,
      whisperBusyUntil: true,
    },
  });
  if (!fresh || fresh.endedAt !== null || !fresh.seniorLegId || !fresh.seniorLegAnswered) return false;

  const now = new Date();
  // Another whisper started while this one waited: do not talk over it.
  if (busyRemainingMs(fresh.whisperBusyUntil, now) > 0) return false;

  const outcome = await claimAndPlayWarning(
    { ...session, seniorLegId: fresh.seniorLegId },
    args,
    now,
    WHISPER_COOLDOWN_MS.warnSeniorGoingAlong,
    fresh.lastWarnAt,
  );
  return outcome === "played";
};

const handleWarnSenior = async (
  session: ListenerSession,
  args: Record<string, unknown>,
  now: Date,
): Promise<SwaigReply> => {
  // The model never writes advice: `buildWarningWhisper` maps the enum to a fixed sentence.
  const redFlag = redFlagSentenceFor(resolveWarningParts(args));
  const riskScore = normalizeRiskScore(args.risk_score);
  const goingAlong = parseGoingAlong(args.senior_going_along);
  const minGapMs = goingAlong
    ? WHISPER_COOLDOWN_MS.warnSeniorGoingAlong
    : WHISPER_COOLDOWN_MS.warnSenior;

  if (!canWhisper(session)) {
    // No whisper, no cooldown claim, no Alert_Call. The flag is still recorded.
    after(() => finishWarning(session, redFlag, riskScore, false));
    return whisperSkipReply(session);
  }

  const busyMs = busyRemainingMs(session.whisperBusyUntil, now);
  if (busyMs > 0) {
    if (goingAlong && busyMs <= WHISPER_BUSY.maxGoingAlongWaitMs) {
      // Wait out the current whisper off the request path so this reply stays within budget.
      after(async () => {
        const played = await playWarningAfterBusy(session, args, busyMs).catch((error) => {
          logError("deferred warn_senior whisper failed", error);
          return false;
        });
        await finishWarning(session, redFlag, riskScore, played);
      });
      return reply(WARNING_WAITING);
    }
    // Skipped: no cooldown claimed, so the next warning is not penalised.
    after(() => finishWarning(session, redFlag, riskScore, false));
    return reply(WARNING_SKIPPED_BUSY);
  }

  const outcome = await claimAndPlayWarning(session, args, now, minGapMs, session.lastWarnAt);
  if (outcome === "cooldown") return reply(WARNING_SKIPPED_COOLDOWN);
  if (outcome === "failed") return reply(WHISPER_FAILED);

  after(() => finishWarning(session, redFlag, riskScore, true));
  return reply("Warning played to the senior.");
};

const handleReplyToSenior = async (
  session: ListenerSession,
  args: Record<string, unknown>,
  now: Date,
): Promise<SwaigReply> => {
  if (!canWhisper(session)) return whisperSkipReply(session);
  // Never talk over a whisper that is still playing; skip without claiming the cooldown.
  if (busyRemainingMs(session.whisperBusyUntil, now) > 0) return reply(REPLY_SKIPPED_BUSY);

  const previous = session.lastReplyAt;
  if (!(await claimReplyCooldown(session.id, now))) {
    return reply(REPLY_SKIPPED_COOLDOWN);
  }

  const text = buildReplyWhisper(args.message as string | undefined);
  try {
    await playToSenior(session.seniorLegId, text);
  } catch (error) {
    logError("reply_to_senior whisper failed", error);
    await rollbackReplyCooldown(session.id, now, previous).catch((rollbackError) =>
      logError("reply_to_senior cooldown rollback failed", rollbackError),
    );
    return reply(WHISPER_FAILED);
  }
  await recordWhisperBusy(session.id, text);
  return reply("Reply played to the senior.");
};

/** Plays a short status whisper for `add_family`; a failure is reported, never thrown. */
const tryWhisper = async (seniorLegId: string, text: string): Promise<boolean> => {
  try {
    await playToSenior(seniorLegId, text);
    return true;
  } catch (error) {
    logError("add_family whisper failed", error);
    return false;
  }
};

const handleAddFamily = async (
  session: ListenerSession,
  args: Record<string, unknown>,
): Promise<SwaigReply> => {
  // Dialing family before the Senior answered would whisper to nobody.
  if (!canWhisper(session)) return whisperSkipReply(session);
  const legId = session.seniorLegId;

  const name = typeof args.name === "string" ? args.name : "";
  const familyContacts = await prisma.knownContact.findMany({
    where: { seniorId: session.senior.id, isFamily: true },
    select: { e164Number: true, displayName: true },
  });
  const dialedMarkers = await prisma.processedToolCall.findMany({
    where: { callSessionId: session.id, dedupeKey: { startsWith: FAMILY_MARKER_PREFIX } },
    select: { dedupeKey: true },
  });
  const alreadyDialed = dialedMarkers.map((row) => row.dedupeKey.slice(FAMILY_MARKER_PREFIX.length));

  const resolution = resolveFamilyDialTargets(familyContacts, name, alreadyDialed);

  if (resolution.outcome === FAMILY_DIAL_OUTCOMES.notFound) {
    const played = await tryWhisper(legId, "I don't have a number for them.");
    return reply(played ? "No matching family contact." : WHISPER_FAILED);
  }
  if (resolution.outcome === FAMILY_DIAL_OUTCOMES.ambiguous) {
    const played = await tryWhisper(legId, "I have more than one family contact with that name. Which one do you mean?");
    return reply(played ? "More than one family contact matches." : WHISPER_FAILED);
  }
  if (resolution.outcome !== FAMILY_DIAL_OUTCOMES.dial) {
    return reply("That family member is already on the call.");
  }

  const { contact, e164Number } = resolution;
  const from = session.senior.protectionNumber?.e164Number;
  const markerKey = `${FAMILY_MARKER_PREFIX}${e164Number}`;
  const spokenName = contact.displayName ?? name;
  if (!from) return reply(WHISPER_FAILED);

  // Remember the dial atomically so a concurrent request cannot dial the same person twice.
  try {
    await prisma.processedToolCall.create({
      data: { callSessionId: session.id, dedupeKey: markerKey, responseJson: "{}" },
    });
  } catch (error) {
    if (isUniqueViolation(error)) return reply("That family member is already on the call.");
    throw error;
  }

  const releaseMarker = () =>
    prisma.processedToolCall
      .deleteMany({ where: { callSessionId: session.id, dedupeKey: markerKey } })
      .catch((error) => logError("family marker release failed", error));

  let familyLegId: string;
  try {
    ({ callId: familyLegId } = await withTimeout(
      dialCall({
        from,
        to: e164Number,
        swml: buildFamilyDialSwml(
          session.conferenceName,
          `Operator here. ${session.senior.user.name} would like you to join a call.`,
        ),
        statusUrl: dialStatusUrl(),
        statusEvents: ["ringing", "answered", "ended"],
        timeoutSeconds: OUTBOUND_DIAL_TIMEOUT_SECONDS,
      }),
      REST_TIMEOUT_MS,
    ));
  } catch (error) {
    logError("add_family dial failed", error);
    await releaseMarker();
    const played = await tryWhisper(legId, `${spokenName} did not answer.`);
    return reply(played ? "The family member did not answer." : WHISPER_FAILED);
  }

  try {
    await prisma.callSession.update({
      where: { id: session.id },
      data: { familyLegIds: { push: familyLegId } },
    });
  } catch (error) {
    logError("storing family leg id failed", error);
  }

  const played = await tryWhisper(legId, `Calling ${spokenName} now.`);
  return reply(played ? `Calling ${spokenName} now.` : WHISPER_FAILED);
};

/** Reads `argument.parsed[0]` as an object, or `{}`. */
const readArguments = (body: Record<string, unknown>): Record<string, unknown> => {
  const argument = body.argument;
  if (!argument || typeof argument !== "object") return {};
  const parsed = (argument as { parsed?: unknown }).parsed;
  const first = Array.isArray(parsed) ? parsed[0] : undefined;
  return first && typeof first === "object" && !Array.isArray(first)
    ? (first as Record<string, unknown>)
    : {};
};

const LISTENER_FUNCTIONS: ReadonlySet<string> = new Set(Object.values(LISTENER_TOOLS));

export const isListenerTool = (functionName: string): boolean =>
  LISTENER_FUNCTIONS.has(functionName);

/**
 * Runs one Listener tool call. Unknown call ids get an empty reply and no action
 * (Req 13.2). Duplicate deliveries replay the stored reply without side effects
 * (Req 13.10, 19.4), before any cooldown is claimed.
 */
export const handleListenerTool = async (
  functionName: string,
  body: Record<string, unknown>,
  callId: string,
): Promise<Response> => {
  const session = await resolveCallSession(callId);
  if (!session) return Response.json({});

  const args = readArguments(body);
  const now = new Date();
  const dedupeKey = dedupeKeyFor(functionName, args, now);

  try {
    await prisma.processedToolCall.create({
      data: { callSessionId: session.id, dedupeKey, responseJson: "{}" },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const stored = await prisma.processedToolCall.findUnique({
      where: { callSessionId_dedupeKey: { callSessionId: session.id, dedupeKey } },
      select: { responseJson: true },
    });
    let replay: unknown = {};
    try {
      replay = JSON.parse(stored?.responseJson ?? "{}");
    } catch {
      replay = {};
    }
    return Response.json(replay);
  }

  let result: SwaigReply;
  try {
    if (functionName === LISTENER_TOOLS.warnSenior) result = await handleWarnSenior(session, args, now);
    else if (functionName === LISTENER_TOOLS.replyToSenior) result = await handleReplyToSenior(session, args, now);
    else result = await handleAddFamily(session, args);
  } catch (error) {
    logError(`${functionName} failed`, error);
    result = reply(WHISPER_FAILED);
  }

  await prisma.processedToolCall
    .update({
      where: { callSessionId_dedupeKey: { callSessionId: session.id, dedupeKey } },
      data: { responseJson: JSON.stringify(result) },
    })
    .catch((error) => logError("storing tool reply failed", error));

  return Response.json(result);
};
