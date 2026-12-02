"use server";

/**
 * Verification server actions for the signed-in account.
 *
 * Every action reads the caller's own session and acts only on that account;
 * none takes an account id, so one account cannot target another (Req 7.3, 7.4).
 * Failures return fixed messages and never include tokens, codes or API keys.
 */

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logError } from "@/lib/log-redaction";
import { checkPhoneVerification } from "@/lib/prelude";
import {
  completeVerificationIfReady,
  createPhoneVerificationForUser,
  issueEmailVerification,
  maskPhoneNumber,
  SMS_SEND_FAILED_MESSAGE,
} from "@/lib/verification-service";

const INCORRECT_CODE_MESSAGE = "That code is incorrect or has expired";
const EXHAUSTED_MESSAGE = "Too many incorrect attempts. Request a new code.";
const NO_CODE_MESSAGE = "Request a new code first.";
const CHECK_FAILED_MESSAGE = "We could not check the code. Try again.";
const SIGNED_OUT_MESSAGE = "Please sign in again.";
const CODE_PATTERN = /^\d{6}$/;

/** `pending` is true while Prelude is not configured: nothing was sent. */
export type VerificationActionResult =
  | { ok: true; pending?: boolean }
  | { ok: false; message: string; retryAfterSeconds?: number; blocked?: boolean };

export interface VerificationStatus {
  readonly emailVerified: boolean;
  readonly phoneVerified: boolean;
  /** Last 4 digits only. */
  readonly maskedPhone: string;
}

const getCurrentAccount = async () => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  return prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      name: true,
      email: true,
      emailVerified: true,
      phoneVerified: true,
      verificationPhoneNumber: true,
    },
  });
};

export const resendVerificationEmail = async (): Promise<VerificationActionResult> => {
  try {
    const user = await getCurrentAccount();
    if (!user) return { ok: false, message: SIGNED_OUT_MESSAGE };
    if (user.emailVerified) return { ok: true };
    return await issueEmailVerification(user);
  } catch {
    logError("[verification] resendVerificationEmail failed");
    return { ok: false, message: "We could not send the email. Try again." };
  }
};

export const sendPhoneVerificationCode = async (): Promise<VerificationActionResult> => {
  try {
    const user = await getCurrentAccount();
    if (!user) return { ok: false, message: SIGNED_OUT_MESSAGE };
    if (user.phoneVerified) return { ok: true };
    if (!user.verificationPhoneNumber) return { ok: false, message: SMS_SEND_FAILED_MESSAGE };
    return await createPhoneVerificationForUser(user.id, user.verificationPhoneNumber);
  } catch {
    logError("[verification] sendPhoneVerificationCode failed");
    return { ok: false, message: SMS_SEND_FAILED_MESSAGE };
  }
};

export const checkPhoneVerificationCode = async (
  code: string,
): Promise<VerificationActionResult> => {
  try {
    const user = await getCurrentAccount();
    if (!user) return { ok: false, message: SIGNED_OUT_MESSAGE };
    if (user.phoneVerified) return { ok: true };

    const submitted = typeof code === "string" ? code.trim() : "";
    if (!CODE_PATTERN.test(submitted)) return { ok: false, message: INCORRECT_CODE_MESSAGE };

    const latest = await prisma.phoneVerification.findFirst({
      where: { userId: user.id, status: { not: "superseded" } },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true },
    });
    if (!latest) return { ok: false, message: NO_CODE_MESSAGE };
    // An exhausted verification accepts no further checks (Req 3.7).
    if (latest.status === "exhausted") return { ok: false, message: EXHAUSTED_MESSAGE };
    if (latest.status !== "pending") return { ok: false, message: NO_CODE_MESSAGE };

    if (!user.verificationPhoneNumber) return { ok: false, message: NO_CODE_MESSAGE };

    const checked = await checkPhoneVerification(user.verificationPhoneNumber, submitted);
    if (!checked.ok) {
      if (checked.reason === "too_many_checks") {
        await prisma.phoneVerification.update({
          where: { id: latest.id },
          data: { status: "exhausted" },
        });
        return {
          ok: false,
          message: EXHAUSTED_MESSAGE,
          retryAfterSeconds: checked.retryAfterSeconds,
        };
      }
      return {
        ok: false,
        message: checked.reason === "config_missing" ? NO_CODE_MESSAGE : CHECK_FAILED_MESSAGE,
      };
    }

    switch (checked.status) {
      case "success": {
        await prisma.$transaction([
          prisma.phoneVerification.update({
            where: { id: latest.id },
            data: { status: "verified" },
          }),
          prisma.user.update({ where: { id: user.id }, data: { phoneVerified: true } }),
        ]);
        await completeVerificationIfReady(user.id);
        return { ok: true };
      }
      case "expired_or_not_found":
        await prisma.phoneVerification.update({
          where: { id: latest.id },
          data: { status: "expired" },
        });
        return { ok: false, message: INCORRECT_CODE_MESSAGE };
      case "failure":
      default:
        return { ok: false, message: INCORRECT_CODE_MESSAGE };
    }
  } catch {
    logError("[verification] checkPhoneVerificationCode failed");
    return { ok: false, message: CHECK_FAILED_MESSAGE };
  }
};

export const getVerificationStatus = async (): Promise<VerificationStatus> => {
  try {
    const user = await getCurrentAccount();
    if (!user) return { emailVerified: false, phoneVerified: false, maskedPhone: "" };
    return {
      emailVerified: user.emailVerified,
      phoneVerified: user.phoneVerified,
      maskedPhone: maskPhoneNumber(user.verificationPhoneNumber),
    };
  } catch {
    logError("[verification] getVerificationStatus failed");
    return { emailVerified: false, phoneVerified: false, maskedPhone: "" };
  }
};
