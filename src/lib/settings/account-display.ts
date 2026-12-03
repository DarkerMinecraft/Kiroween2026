/**
 * Pure display helpers for the Settings page: sign-in identifier, request
 * mailto links and date formatting. No I/O.
 */

import { isPlaceholderEmail } from "@/lib/placeholder-email";

export type PrivacyRequestType = "correction" | "human_review" | "appeal";

const REQUEST_SUBJECTS: Readonly<Record<PrivacyRequestType, string>> = {
  correction: "Request to correct my data",
  human_review: "Request for human review of an automated result",
  appeal: "Appeal of a refused privacy request",
};

/**
 * The identifier to show for sign-in: the username when the email is the
 * reserved placeholder of a username-only Senior (Req 2.2), else the email.
 */
export const signInIdentifier = (email: string, username: string | null): string =>
  isPlaceholderEmail(email) ? (username ?? "") : email;

/** Email shown on the page, or null when it is a placeholder (Req 2.2). */
export const visibleEmail = (email: string): string | null =>
  isPlaceholderEmail(email) ? null : email;

/**
 * Builds a mailto link to the privacy mailbox whose subject carries the
 * request type and the account identifier (Req 12.3).
 */
export const buildPrivacyMailto = (
  mailbox: string,
  type: PrivacyRequestType,
  accountIdentifier: string,
): string => {
  const subject = `${REQUEST_SUBJECTS[type]} (account: ${accountIdentifier})`;
  return `mailto:${mailbox}?subject=${encodeURIComponent(subject)}`;
};

/** Current time in ms, read outside component bodies. */
export const currentTimeMs = (): number => Date.now();

/** Formats a date as "December 2, 2026" in UTC. */
export const formatDateUtc = (value: Date): string =>
  value.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
