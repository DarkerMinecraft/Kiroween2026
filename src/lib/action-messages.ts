/**
 * A generic, user-safe message for infrastructure/internal failures. It carries
 * no exception internals and never echoes submitted values, so it is safe to
 * surface directly to the user.
 */
export const GENERIC_FAILURE_MESSAGE = "Something went wrong. Please try again.";
