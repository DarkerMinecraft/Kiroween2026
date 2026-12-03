/**
 * Public sign-up switch.
 *
 * New Caregiver/Partner sign-ups are CLOSED unless
 * `NEXT_PUBLIC_SIGNUPS_OPEN` is exactly "true". Closed is the default, so a
 * missing or misspelled value never opens registration by accident.
 *
 * This only gates public self-registration (the `/login?mode=signup` form, the
 * `registerAccount` server action and Better Auth's `/sign-up/email` endpoint).
 * Existing users can still sign in, reset passwords, and a signed-in Caregiver
 * can still add a Senior.
 *
 * Because it is a `NEXT_PUBLIC_*` variable it is inlined into the client bundle
 * at build time: to reopen sign-ups, set it for both the build and the runtime
 * (in Docker, pass it as a build arg as well as an env var) and redeploy.
 */
export const signupsOpen = (): boolean =>
  process.env.NEXT_PUBLIC_SIGNUPS_OPEN === "true";

/** User-facing message shown wherever a sign-up is refused. */
export const SIGNUPS_CLOSED_MESSAGE =
  "We're not accepting new accounts right now.";
