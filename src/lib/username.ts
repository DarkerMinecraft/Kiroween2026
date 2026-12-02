/** Username rules shared by Better Auth's username plugin and Senior creation. */

export const MIN_USERNAME_LENGTH = 3;
export const MAX_USERNAME_LENGTH = 30;

/** Lowercase letters, digits, underscore and dot. Never contains `@`. */
const USERNAME_PATTERN = /^[a-z0-9_.]+$/;

/** Trims and lowercases a typed username. */
export const normalizeUsername = (value: string): string =>
  value.trim().toLowerCase();

/** Validates an already-normalized username; returns a message, or null when valid. */
export const usernameProblem = (username: string): string | null => {
  if (
    username.length < MIN_USERNAME_LENGTH ||
    username.length > MAX_USERNAME_LENGTH
  )
    return `Username must be ${MIN_USERNAME_LENGTH} to ${MAX_USERNAME_LENGTH} characters`;
  if (!USERNAME_PATTERN.test(username))
    return "Username can use letters, numbers, dots and underscores only";
  return null;
};
