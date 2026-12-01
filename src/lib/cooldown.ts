/**
 * Pure whisper-cooldown predicate shared by `warn_senior` and `reply_to_senior`.
 *
 * Returns true when a whisper was last played less than `cooldownMs` before
 * `now`. The live accept/reject decision is made by the atomic claims in
 * `call-session.ts`; this predicate is for reasoning about spacing and tests.
 */
export const isWithinCooldown = (
  now: Date,
  lastPlayedAt: Date | null,
  cooldownMs: number,
): boolean =>
  lastPlayedAt !== null && now.getTime() - lastPlayedAt.getTime() < cooldownMs;
