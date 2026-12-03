import { auth } from "@/lib/auth";

/** Where the emailed link lands; the page reads `?token=` and sets the password. */
export const PASSWORD_SETUP_PATH = "/reset-password";

/**
 * Emails a Senior a link to choose their own password. Uses Better Auth's
 * reset-password flow, so the token is stored hashed-by-id in `verification`,
 * expires after `PASSWORD_SETUP_TTL_DAYS`, and is single use. Never returns or
 * logs the token or the link.
 */
export const sendSeniorInvite = async (email: string): Promise<void> => {
  await auth.api.requestPasswordReset({
    body: { email, redirectTo: PASSWORD_SETUP_PATH },
  });
};
