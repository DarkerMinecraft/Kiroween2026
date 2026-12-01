import {
  ADVICE_KEYS,
  ADVICE_SENTENCES,
  DEFAULT_ADVICE_KEY,
  type AdviceKey,
} from "./constants";
import { evaluateSafetyFilter } from "./safety-filter";
import { countWords } from "./word-count";

export { countWords };

export const WARNING_FALLBACK_SENTENCE = "Something about this call doesn't add up.";
export const WARNING_PREFIX = "Operator here. ";
/**
 * Word caps for the model-written parts of a Warning_Whisper. Worst case is
 * "Operator here." (2) + scheme (8) + why (8) + the longest advice sentence (12)
 * = 30 words, about 12 seconds of speech, so two whispers can be kept apart.
 */
export const MAX_SCHEME_WORDS = 8;
export const MAX_WHY_WORDS = 8;
/** Whole-whisper cap. A whisper never has this many words or more (30 words max). */
export const MAX_WARNING_WORDS = 31;

const ADVICE_VALUES: ReadonlySet<string> = new Set(Object.values(ADVICE_KEYS));

const ensureTerminalPunctuation = (sentence: string): string =>
  /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;

/**
 * Maps the model's `advice` value to a known key. Anything unknown or missing
 * becomes `dont_share`: it is true of almost every scam call and never tells the
 * Senior to do something risky.
 */
export const resolveAdviceKey = (advice: unknown): AdviceKey =>
  typeof advice === "string" && ADVICE_VALUES.has(advice)
    ? (advice as AdviceKey)
    : DEFAULT_ADVICE_KEY;

/**
 * Returns the trimmed model-written part, or null when it is not a string, is
 * empty, exceeds `maxWords`, or is rejected by the Safety_Filter.
 */
export const usablePart = (value: unknown, maxWords: number): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || countWords(trimmed) > maxWords) return null;
  return evaluateSafetyFilter(trimmed).allowed ? trimmed : null;
};

export interface WarningParts {
  readonly scheme: string | null;
  readonly why: string | null;
  readonly advice: AdviceKey;
}

/** Validates the model's `scheme`, `why` and `advice`. A failing part becomes null. */
export const resolveWarningParts = (input: {
  readonly scheme?: unknown;
  readonly why?: unknown;
  readonly advice?: unknown;
}): WarningParts => ({
  scheme: usablePart(input.scheme, MAX_SCHEME_WORDS),
  why: usablePart(input.why, MAX_WHY_WORDS),
  advice: resolveAdviceKey(input.advice),
});

/**
 * The sentence stored on the FlaggedEvent and read out in the Alert_Call: the
 * scheme, else the why, else the fallback.
 */
export const redFlagSentenceFor = (parts: WarningParts): string =>
  parts.scheme ?? parts.why ?? WARNING_FALLBACK_SENTENCE;

/**
 * Builds "Operator here. <scheme> <why> <advice sentence>".
 *
 * - `scheme` and `why` each must pass the word cap and the Safety_Filter; a
 *   failing part is dropped. If both fail, the fallback sentence is used.
 * - The advice sentence comes from ADVICE_SENTENCES; unknown advice is `dont_share`.
 * - If the result would reach MAX_WARNING_WORDS, `why` is dropped.
 */
export const buildWarningWhisper = (input: {
  readonly scheme?: unknown;
  readonly why?: unknown;
  readonly advice?: unknown;
}): string => {
  const { scheme, why, advice } = resolveWarningParts(input);
  const adviceSentence = ADVICE_SENTENCES[advice];
  const compose = (parts: readonly string[]): string =>
    `${WARNING_PREFIX}${parts.map(ensureTerminalPunctuation).join(" ")} ${adviceSentence}`;

  const parts = [scheme, why].filter((part): part is string => part !== null);
  if (parts.length === 0) return compose([WARNING_FALLBACK_SENTENCE]);

  const full = compose(parts);
  if (countWords(full) < MAX_WARNING_WORDS || scheme === null) return full;
  return compose([scheme]);
};

/** Returns the score when it is an integer from 0 to 100, otherwise null. */
export const normalizeRiskScore = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100
    ? value
    : null;

/** True only for a real boolean `true` or the string "true". */
export const parseGoingAlong = (value: unknown): boolean =>
  value === true || (typeof value === "string" && value.trim().toLowerCase() === "true");
