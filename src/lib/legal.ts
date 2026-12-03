/**
 * Facts shared by the Terms of Service and Privacy Policy pages.
 *
 * Values in square brackets are placeholders. Replace each one with the real
 * value before launch. `findLegalPlaceholders` lists the ones still open.
 */

/** Date both documents were last changed (ISO 8601). Bump on every edit. */
export const LEGAL_LAST_UPDATED = "2026-12-10";

export const LEGAL_PRODUCT_NAME = "Mabel";

/** Operator of the service. Replace with the registered legal name. */
export const LEGAL_COMPANY_NAME = "Mabel";

export const LEGAL_COMPANY_ADDRESS = "the United States (online business, contact by email)";

/** Mailbox for privacy requests and complaints. */
export const LEGAL_PRIVACY_EMAIL = "privacy@mabel.darkermine.dev";

/** Mailbox for support and billing questions. */
export const LEGAL_SUPPORT_EMAIL = "support@mabel.darkermine.dev";

/** Law that governs the Terms for business and US users. */
export const LEGAL_GOVERNING_LAW = "the Commonwealth of Virginia";

/** Courts with jurisdiction over disputes under the Terms. */
export const LEGAL_VENUE = "the Commonwealth of Virginia";

/** Days a Call_Record is kept when no other window is configured. */
export const LEGAL_DEFAULT_RETENTION_DAYS = 365;

/** Years billing records (ids, plan, amounts, dates) are kept after account deletion. */
export const LEGAL_BILLING_RETENTION_YEARS = 7;

/** Days we take to answer a privacy request. */
export const LEGAL_REQUEST_RESPONSE_DAYS = 30;

const PLACEHOLDER_PATTERN = /\[[^\]]+\]/;

/** Names of the legal constants that still hold a bracketed placeholder. */
export const findLegalPlaceholders = (): string[] =>
  Object.entries({
    LEGAL_COMPANY_NAME,
    LEGAL_COMPANY_ADDRESS,
    LEGAL_PRIVACY_EMAIL,
    LEGAL_SUPPORT_EMAIL,
    LEGAL_GOVERNING_LAW,
    LEGAL_VENUE,
  })
    .filter(([, value]) => PLACEHOLDER_PATTERN.test(value))
    .map(([name]) => name);

/** Formats an ISO date as, for example, "December 2, 2026" (UTC). */
export const formatLegalDate = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
