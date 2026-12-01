/**
 * Pure caller classification for inbound calls.
 *
 * No database or IO access, so routing rules can be validated with
 * property-based tests without mocking Prisma. Normalization and exact
 * matching reuse the helpers in `./phone`.
 *
 * Rules:
 * - A normalized number that matches a Blocked_Number is Blocked, even when it
 *   also matches a Saved_Contact (Req 1.5).
 * - Otherwise a match against a Saved_Contact is Saved (Req 1.1).
 * - Anything else is Unknown. A number that cannot be normalized is Unknown
 *   and the original raw value is preserved unmodified (Req 1.8).
 */

import {
  matchesKnownContact,
  normalizeToE164,
  type DefaultRegion,
} from "./phone";

export const CALLER_CLASSES = {
  blocked: "blocked",
  saved: "saved",
  unknown: "unknown",
} as const;

export type CallerClass = (typeof CALLER_CLASSES)[keyof typeof CALLER_CLASSES];

/** Minimal shape of a stored number the classifier needs. */
export interface ClassifiableNumber {
  readonly e164Number: string;
}

export interface BlockedCaller {
  readonly callerClass: typeof CALLER_CLASSES.blocked;
  readonly e164: string;
  readonly match: ClassifiableNumber;
}

export interface SavedCaller<TContact extends ClassifiableNumber = ClassifiableNumber> {
  readonly callerClass: typeof CALLER_CLASSES.saved;
  readonly e164: string;
  readonly match: TContact;
}

export interface UnknownCaller {
  readonly callerClass: typeof CALLER_CLASSES.unknown;
  /** Normalized number, or null when normalization failed. */
  readonly e164: string | null;
  /** The original, unmodified Caller_Number as received. */
  readonly rawNumber: string;
  readonly normalizationFailed: boolean;
}

export type CallerClassification<TContact extends ClassifiableNumber = ClassifiableNumber> =
  | BlockedCaller
  | SavedCaller<TContact>
  | UnknownCaller;

export interface ClassifyCallerInput<
  TContact extends ClassifiableNumber = ClassifiableNumber,
> {
  readonly rawNumber: string;
  readonly defaultRegion: DefaultRegion;
  readonly blockedNumbers: readonly ClassifiableNumber[];
  readonly savedContacts: readonly TContact[];
}

export const classifyCaller = <TContact extends ClassifiableNumber = ClassifiableNumber>({
  rawNumber,
  defaultRegion,
  blockedNumbers,
  savedContacts,
}: ClassifyCallerInput<TContact>): CallerClassification<TContact> => {
  const normalized = normalizeToE164(rawNumber, defaultRegion);

  if (!normalized.ok) {
    return {
      callerClass: CALLER_CLASSES.unknown,
      e164: null,
      rawNumber,
      normalizationFailed: true,
    };
  }

  const { e164 } = normalized;

  const blocked = blockedNumbers.find((entry) =>
    matchesKnownContact(e164, entry.e164Number),
  );
  if (blocked) return { callerClass: CALLER_CLASSES.blocked, e164, match: blocked };

  const saved = savedContacts.find((contact) =>
    matchesKnownContact(e164, contact.e164Number),
  );
  if (saved) return { callerClass: CALLER_CLASSES.saved, e164, match: saved };

  return {
    callerClass: CALLER_CLASSES.unknown,
    e164,
    rawNumber,
    normalizationFailed: false,
  };
};
