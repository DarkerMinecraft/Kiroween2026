import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { logError } from "@/lib/log-redaction";
import { renderPasswordSetupEmail } from "@/lib/email-templates/password-setup-email";
import { signupsOpen } from "@/lib/signups";

/** Password setup and reset links stay valid for 7 days, so a senior has time to open an invite. */
export const PASSWORD_SETUP_TTL_DAYS = 7;
const PASSWORD_SETUP_TTL_SECONDS = PASSWORD_SETUP_TTL_DAYS * 24 * 60 * 60;

/**
 * Better Auth server instance.
 *
 * Wired to Prisma via the Prisma adapter. Email/password sign-in is enabled
 * out of the box; add social providers, plugins, etc. as needed.
 *
 * A Senior never gets a password from a Caregiver. They get an emailed link
 * (Better Auth's reset-password flow) and choose their own. Opening that link
 * proves they own the email, so a successful reset also marks it verified.
 *
 * Required environment variables:
 * - BETTER_AUTH_SECRET: random secret used to sign tokens/cookies.
 * - BETTER_AUTH_URL: the base URL of the app (e.g. http://localhost:3000).
 */
export const auth = betterAuth({
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  emailAndPassword: {
    enabled: true,
    // Blocks Better Auth's public `/api/auth/sign-up/email` endpoint (and
    // `auth.api.signUpEmail`) while sign-ups are closed. Senior creation uses
    // the internal adapter, so Caregivers can still add Seniors.
    disableSignUp: !signupsOpen(),
    resetPasswordTokenExpiresIn: PASSWORD_SETUP_TTL_SECONDS,
    sendResetPassword: async ({ user, url }) => {
      const rendered = renderPasswordSetupEmail({
        recipientName: user.name,
        setupUrl: url,
        expiresInDays: PASSWORD_SETUP_TTL_DAYS,
      });
      const sent = await sendEmail({ to: user.email, ...rendered });
      if (!sent.ok) logError("[password-setup] sending the email failed");
    },
    onPasswordReset: async ({ user }) => {
      await prisma.user.update({
        where: { id: user.id },
        data: { emailVerified: true },
      });
    },
  },
  // `nextCookies` MUST be the last plugin. Its `before` hook lets Better Auth
  // set the session cookie on the response when an `auth.api.*` method (e.g.
  // `signUpEmail`) is called from a Next.js Server Action, such as the
  // `registerCaregiver` action. Without it, that cookie-setting step produces a
  // response the Server Action runtime can't interpret, surfacing on the client
  // as "An unexpected response was received from the server."
  plugins: [
    nextCookies(),
  ],
  // Add social providers here, for example:
  // socialProviders: {
  //   github: {
  //     clientId: process.env.GITHUB_CLIENT_ID!,
  //     clientSecret: process.env.GITHUB_CLIENT_SECRET!,
  //   },
  // },
});
