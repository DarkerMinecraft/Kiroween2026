/**
 * Server-side helpers for email and phone verification.
 *
 * These live outside `src/app/actions/verification.ts` because a "use server"
 * file may only export async server actions, and these helpers take an
 * account id (they are never callable from the browser). They are used by the
 * verification actions, the verify-email route and `registerAccount`.
 *
 * Nothing here logs or returns a raw token, an SMS code or an API key.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { logError } from "@/lib/log-redaction";
import { sendEmail } from "@/lib/email";
import { createPhoneVerification } from "@/lib/prelude";
import { checkAndRecordSend } from "@/lib/verification-rate-limit";
import { renderVerificationEmail } from "@/lib/email-templates/verification-email";
import { renderWelcomeEmail } from "@/lib/email-templates/welcome-email";
import { resolveRole } from "@/lib/authz";
import { dashboardPathForRole } from "@/lib/role-routing";

export const EMAIL_SEND_FAILED_MESSAGE = "We could not send the email. Try again.";
export const SMS_SEND_FAILED_MESSAGE = "We could not send the text. Try again.";
export const TOO_MANY_CODES_MESSAGE = "Too many codes requested. Try again later.";
export const WAIT_BEFORE_RESEND_MESSAGE =
  "Please wait a moment before requesting another code.";
export const SMS_BLOCKED_MESSAGE =
  "We can't text this number. Verify with email or contact support.";

/** Email verification links live for 24 hours (Req 2.4). */
export const TOKEN_TTL_HOURS = 24;
const TOKEN_TTL_MS = TOKEN_TTL_HOURS * 60 * 60 * 1000;
/** 16 bytes = 128 bits of randomness (Req 2.3). */
const TOKEN_BYTES = 16;

/** The `channel` value of the one-row-per-account welcome email marker. */
const WELCOME_CHANNEL = "welcome";

export type ServiceResult =
  | { ok: true; pending?: boolean }
  | { ok: false; message: string; retryAfterSeconds?: number; blocked?: boolean };

// --- Token helpers ---------------------------------------------------------

export const generateVerificationToken = (): string =>
  randomBytes(TOKEN_BYTES).toString("hex");

export const hashVerificationToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

/** Constant-time comparison of two hex SHA-256 digests (Req 7.1). */
export const hashesMatch = (a: string, b: string): boolean => {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
};

/** Public origin from `APP_BASE_URL` only (Req 7.6). Empty when unset. */
const appBaseUrl = (): string =>
  (process.env.APP_BASE_URL ?? "").trim().replace(/\/+$/, "");

export const buildVerificationUrl = (userId: string, token: string): string | null => {
  const base = appBaseUrl();
  if (!base) return null;
  const query = new URLSearchParams({ uid: userId, token });
  return `${base}/api/verify-email?${query.toString()}`;
};

/** Last 4 digits only, for display. */
export const maskPhoneNumber = (e164: string | null): string => {
  const digits = (e164 ?? "").replace(/\D/g, "");
  return digits.length >= 4 ? `***${digits.slice(-4)}` : "";
};

export const isPreludeConfigured = (): boolean => Boolean(process.env.PRELUDE_API_KEY);

// --- Email -----------------------------------------------------------------

export interface VerificationRecipient {
  readonly id: string;
  readonly name: string;
  readonly email: string;
}

/**
 * Issues one verification email for the account: enforces the hourly cap,
 * invalidates earlier unused tokens, stores the hash of a fresh token and sends
 * the link. The account is never changed on failure (Req 2.7, 2.8).
 */
export const issueEmailVerification = async (
  user: VerificationRecipient,
): Promise<ServiceResult> => {
  try {
    const limit = await checkAndRecordSend("email", user.id);
    if (!limit.allowed) return { ok: false, message: TOO_MANY_CODES_MESSAGE };

    const token = generateVerificationToken();
    const url = buildVerificationUrl(user.id, token);
    if (!url) {
      logError("[verification] APP_BASE_URL is not set; cannot build verification link");
      return { ok: false, message: EMAIL_SEND_FAILED_MESSAGE };
    }

    const created = await prisma.$transaction(async (tx) => {
      await tx.verification.deleteMany({ where: { identifier: user.id } });
      return tx.verification.create({
        data: {
          id: randomBytes(16).toString("hex"),
          identifier: user.id,
          value: hashVerificationToken(token),
          expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
        },
        select: { id: true },
      });
    });

    const rendered = renderVerificationEmail({
      recipientName: user.name,
      verificationUrl: url,
      expiresInHours: TOKEN_TTL_HOURS,
    });
    const sent = await sendEmail({ to: user.email, ...rendered });
    if (!sent.ok) {
      if (sent.reason === "config_missing")
        logError(`[verification] email not configured: ${sent.variable}`);
      await prisma.verification
        .deleteMany({ where: { id: created.id } })
        .catch(() => undefined);
      return { ok: false, message: EMAIL_SEND_FAILED_MESSAGE };
    }
    return { ok: true };
  } catch {
    logError("[verification] issuing email verification failed");
    return { ok: false, message: EMAIL_SEND_FAILED_MESSAGE };
  }
};

export type ConfirmEmailResult = "verified" | "already_verified" | "invalid";

/**
 * Consumes an emailed token for the given account. Compares hashes in constant
 * time; a match marks the email verified and deletes the token (Req 2.5, 2.6, 2.9).
 */
export const confirmEmailToken = async (
  userId: string,
  token: string,
): Promise<ConfirmEmailResult> => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { emailVerified: true },
    });
    if (!user) return "invalid";
    if (user.emailVerified) return "already_verified";

    const submitted = hashVerificationToken(token);
    const rows = await prisma.verification.findMany({
      where: { identifier: userId, expiresAt: { gt: new Date() } },
      select: { id: true, value: true },
    });
    let matchId: string | null = null;
    for (const row of rows) {
      if (hashesMatch(row.value, submitted)) matchId = row.id;
    }
    if (!matchId) return "invalid";

    const consumed = await prisma.$transaction(async (tx) => {
      const deleted = await tx.verification.deleteMany({ where: { id: matchId } });
      if (deleted.count !== 1) return false;
      await tx.user.update({ where: { id: userId }, data: { emailVerified: true } });
      return true;
    });
    if (!consumed) return "invalid";

    await completeVerificationIfReady(userId);
    return "verified";
  } catch {
    logError("[verification] confirming email token failed");
    return "invalid";
  }
};

// --- Phone -----------------------------------------------------------------

/**
 * Creates a Prelude verification for the account's number. A repeat send that
 * returns the same Prelude id reuses the local row; a different id supersedes
 * earlier rows. While Prelude is unconfigured, makes no request and reports a
 * pending state (Req 3.13).
 */
export const createPhoneVerificationForUser = async (
  userId: string,
  e164Number: string,
): Promise<ServiceResult> => {
  if (!isPreludeConfigured()) return { ok: true, pending: true };

  try {
    const limit = await checkAndRecordSend("sms", e164Number);
    if (!limit.allowed) return { ok: false, message: TOO_MANY_CODES_MESSAGE };

    const created = await createPhoneVerification(e164Number);
    if (!created.ok) {
      switch (created.reason) {
        case "config_missing":
          return { ok: true, pending: true };
        case "rate_limited":
          return {
            ok: false,
            message: WAIT_BEFORE_RESEND_MESSAGE,
            retryAfterSeconds: created.retryAfterSeconds,
          };
        case "blocked":
          return { ok: false, message: SMS_BLOCKED_MESSAGE, blocked: true };
        case "send_failed":
          return { ok: false, message: SMS_SEND_FAILED_MESSAGE };
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.phoneVerification.updateMany({
        where: {
          userId,
          preludeVerificationId: { not: created.verificationId },
          status: { in: ["pending", "exhausted"] },
        },
        data: { status: "superseded" },
      });
      await tx.phoneVerification.upsert({
        where: { preludeVerificationId: created.verificationId },
        create: { userId, preludeVerificationId: created.verificationId, status: "pending" },
        update: { status: "pending" },
      });
    });
    return { ok: true };
  } catch {
    logError("[verification] creating phone verification failed");
    return { ok: false, message: SMS_SEND_FAILED_MESSAGE };
  }
};

// --- Completion ------------------------------------------------------------

/**
 * When both the email and the phone are verified, sends the welcome email
 * exactly once. A transaction-scoped advisory lock plus a marker row in
 * `VerificationSendLog` (channel "welcome", not counted by the rate limit)
 * makes concurrent callers send at most one. A send failure is logged only.
 * Returns true when this call claimed and attempted the welcome email.
 */
export const completeVerificationIfReady = async (userId: string): Promise<boolean> => {
  try {
    const claimed = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`welcome:${userId}`}))`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { name: true, email: true, emailVerified: true, phoneVerified: true },
      });
      if (!user || !user.emailVerified || !user.phoneVerified) return null;

      const existing = await tx.verificationSendLog.findFirst({
        where: { userId, channel: WELCOME_CHANNEL },
        select: { id: true },
      });
      if (existing) return null;

      await tx.verificationSendLog.create({ data: { userId, channel: WELCOME_CHANNEL } });
      return user;
    });
    if (!claimed) return false;

    const base = appBaseUrl();
    const role = await resolveRole(userId);
    const dashboardUrl = `${base}${dashboardPathForRole(role)}`;
    if (!base) {
      logError("[verification] APP_BASE_URL is not set; welcome email skipped");
      return true;
    }
    const rendered = renderWelcomeEmail({ recipientName: claimed.name, dashboardUrl });
    const sent = await sendEmail({ to: claimed.email, ...rendered });
    if (!sent.ok) logError("[verification] welcome email failed");
    return true;
  } catch {
    logError("[verification] completing verification failed");
    return false;
  }
};
