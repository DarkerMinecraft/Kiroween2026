/**
 * Readable labels for the call disposition and outcome values stored on
 * `CallRecord.disposition`, `CallRecord.screeningOutcome` and
 * `CallSession.outcome` (Req 14.3, 14.6).
 */

const DISPOSITION_LABELS: Readonly<Record<string, string>> = {
  // CALL_DISPOSITIONS
  connected: "Connected to the senior",
  declined: "Declined",
  not_forwarded: "Not forwarded",
  unscreened: "Not screened",
  recording_failure: "Recording failed",
  // CALL_OUTCOMES
  message_taken: "Message taken",
  blocked: "Blocked number",
  caller_hung_up: "Caller hung up",
  senior_no_answer: "Senior did not answer",
  forwarding_inactive: "Forwarding inactive",
  // screeningOutcome values written by the telephony routes
  known_contact: "Saved contact",
  screening: "Screening",
  message: "Message taken",
  spam: "Spam",
  fraud: "Fraud",
  // Risk categories, used as a screeningOutcome fallback
  Known: "Known contact",
  Allowed: "Allowed",
  Spam: "Spam",
  Fraud: "Fraud",
};

/** Returns a readable label, or the stored value itself when it is unknown. */
export const labelForDisposition = (value: string): string =>
  Object.prototype.hasOwnProperty.call(DISPOSITION_LABELS, value)
    ? DISPOSITION_LABELS[value]
    : value;
