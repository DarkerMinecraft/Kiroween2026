/**
 * Builders for the public webhook URLs SignalWire calls on the Mabel app.
 *
 * The base URL comes from `APP_BASE_URL`, falling back to `BETTER_AUTH_URL`.
 * Every URL carries the shared-secret `token` query parameter the telephony
 * routes validate (`TELEPHONY_WEBHOOK_SECRET`). Never log these URLs in full.
 */

/** Reads the public base URL without a trailing slash. */
const baseUrl = (): string =>
  (process.env.APP_BASE_URL ?? process.env.BETTER_AUTH_URL ?? "")
    .trim()
    .replace(/\/+$/, "");

/** `<base><path>?token=<TELEPHONY_WEBHOOK_SECRET>` for a telephony route. */
const tokenUrl = (path: string, extra: Record<string, string> = {}): string => {
  const token = process.env.TELEPHONY_WEBHOOK_SECRET ?? "";
  const query = new URLSearchParams({ token, ...extra });
  return `${baseUrl()}${path}?${query.toString()}`;
};

/**
 * The SWML inbound-handler URL SignalWire POSTs to for each inbound call:
 * `<base>/api/telephony/inbound?token=<TELEPHONY_WEBHOOK_SECRET>`.
 */
export const inboundHandlerUrl = (): string => tokenUrl("/api/telephony/inbound");

/** Conference `status_callback` URL (Webhook_Token protected). */
export const conferenceStatusUrl = (): string => tokenUrl("/api/telephony/conference-status");

/** `ai_sidecar` lifecycle callback `url` (Webhook_Token protected). */
export const sidecarCallbackUrl = (): string => tokenUrl("/api/telephony/sidecar");

/**
 * SWAIG tool `web_hook_url` (Webhook_Token protected). Pass the Senior id for the
 * Screener's `connect_call`, so the route can resolve the Senior (Req 4.1, 17.1).
 */
export const swaigWebhookUrl = (seniorId?: string): string =>
  tokenUrl("/api/telephony/swaig", seniorId ? { senior: seniorId } : {});

/** REST dial `status_url` for the Senior_Leg and Family_Leg (Webhook_Token protected). */
export const dialStatusUrl = (): string => tokenUrl("/api/telephony/dial-status");

/**
 * REST dial `status_url` for the Alert_Call leg (Webhook_Token protected). The session id
 * lets the route find the session before the dial returns the leg id.
 */
export const alertStatusUrl = (sessionId?: string): string =>
  tokenUrl("/api/telephony/alert-status", sessionId ? { session: sessionId } : {});

/** Alert_Join_Endpoint the Alert_Call transfers to on "1" (Webhook_Token protected). */
export const alertJoinUrl = (sessionId: string): string =>
  tokenUrl("/api/telephony/alert-join", { session: sessionId });

/** Screener `post_prompt_url` (Webhook_Token protected) with the Senior id and optional call id. */
export const reportUrl = (seniorId: string, callId?: string | null): string =>
  tokenUrl("/api/telephony/report", { senior: seniorId, ...(callId ? { call: callId } : {}) });

/**
 * Unreachable_Handler URL the direct-dial `<Dial action>` posts to when the Senior
 * does not answer (Webhook_Token protected). The record id identifies the Call_Record.
 */
export const unreachableUrl = (callRecordId: string): string =>
  tokenUrl("/api/telephony/unreachable", { record: callRecordId });
