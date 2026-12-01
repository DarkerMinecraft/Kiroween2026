/**
 * Pure helpers that decide what the caregiver dashboard shows for a call:
 * the risk label, the parsed screener report, and which outcome label to use.
 */

export const SCAM_WARNING_LABEL = "Scam warning";

export interface RiskLabelInput {
  /** Screener's pre-connect category (e.g. "Allowed"), or null. */
  readonly riskCategory: string | null;
  /** Screener's pre-connect score, or null. */
  readonly riskScore: number | null;
  /** Risk scores of Flagged_Events; null entries are events without a score. */
  readonly flaggedEvents: readonly { readonly riskScore: number | null }[];
}

export interface RiskLabel {
  /** E.g. "Scam warning (90)" or "Allowed (10)"; null when nothing is known. */
  readonly text: string | null;
  /** True when the Listener flagged the call. */
  readonly isWarning: boolean;
}

const withScore = (label: string, score: number | null): string =>
  score !== null ? `${label} (${score})` : label;

/**
 * With Flagged_Events: "Scam warning" plus the highest flagged score (omitted
 * when no event has a score). Otherwise the screener's category and score.
 */
export const deriveRiskLabel = (input: RiskLabelInput): RiskLabel => {
  if (input.flaggedEvents.length > 0) {
    const scores = input.flaggedEvents
      .map((event) => event.riskScore)
      .filter((score): score is number => typeof score === "number" && Number.isFinite(score));
    const max = scores.length > 0 ? Math.max(...scores) : null;
    return { text: withScore(SCAM_WARNING_LABEL, max), isWarning: true };
  }
  if (!input.riskCategory) return { text: null, isWarning: false };
  return { text: withScore(input.riskCategory, input.riskScore), isWarning: false };
};

export interface ParsedReport {
  readonly caller: string | null;
  /** The message the caller left, or null when absent or "none". */
  readonly message: string | null;
  readonly outcome: string | null;
}

const ABSENT_VALUES = new Set(["", "none", "n/a", "null", "unknown"]);

const cleanValue = (value: string): string | null => {
  const trimmed = value.trim();
  return ABSENT_VALUES.has(trimmed.toLowerCase().replace(/\.$/, "")) ? null : trimmed;
};

/** Parses "Caller:", "Message:" and "Outcome:" lines, ignoring case and spacing. */
export const parseReportDetails = (reasonText: string | null | undefined): ParsedReport => {
  const found: { caller: string | null; message: string | null; outcome: string | null } = {
    caller: null,
    message: null,
    outcome: null,
  };
  const seen = new Set<string>();
  for (const line of (reasonText ?? "").split(/\r?\n/)) {
    const match = /^\s*(caller|message|outcome)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase() as keyof typeof found;
    if (seen.has(key)) continue;
    seen.add(key);
    found[key] = cleanValue(match[2]);
  }
  return found;
};

export interface OutcomeInput {
  readonly screeningOutcome: string;
  readonly disposition: string;
  readonly sessionOutcome: string | null;
  readonly reportOutcome: string | null;
}

/** True when the caller was sent to leave a message instead of being connected. */
export const isMessageTaken = (input: OutcomeInput): boolean =>
  input.screeningOutcome === "message" ||
  input.screeningOutcome === "message_taken" ||
  input.sessionOutcome === "message_taken" ||
  (input.disposition === "not_forwarded" &&
    (input.reportOutcome ?? "").toLowerCase().startsWith("message"));

/**
 * The stored value to label as the call's outcome. A message-taken call uses
 * "message_taken", so a trailing "Caller hung up" session outcome is not shown.
 */
export const chooseOutcomeValue = (input: OutcomeInput): string =>
  isMessageTaken(input) ? "message_taken" : (input.sessionOutcome ?? input.disposition);

export const NO_MESSAGE_TEXT = "No message left.";
