/**
 * Placeholder emails for Seniors created with only a username.
 *
 * Better Auth requires a unique `User.email`, so a username-only Senior gets
 * `<username>@senior.mabel.invalid`. The `.invalid` TLD is reserved and can
 * never receive mail. The placeholder is never shown or used for delivery.
 */

export const PLACEHOLDER_EMAIL_DOMAIN = "senior.mabel.invalid";

/** Builds the placeholder email for a (already normalized) username. */
export const placeholderEmailFor = (username: string): string =>
  `${username.trim().toLowerCase()}@${PLACEHOLDER_EMAIL_DOMAIN}`;

/** True when the address belongs to the reserved placeholder domain. */
export const isPlaceholderEmail = (email: string): boolean =>
  email.trim().toLowerCase().endsWith(`@${PLACEHOLDER_EMAIL_DOMAIN}`);
