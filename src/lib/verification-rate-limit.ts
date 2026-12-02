import { prisma } from "@/lib/prisma";

/**
 * Hourly cap on verification sends (Requirements 3.8, 3.9, 7.2).
 *
 * - email: at most MAX_SENDS_PER_WINDOW per Account (key = userId).
 * - sms: at most MAX_SENDS_PER_WINDOW per phone number (key = E.164 number),
 *   counted across every Account whose `verificationPhoneNumber` is that number.
 *
 * Only accepted sends write a `VerificationSendLog` row, so a rejected request
 * never extends its own lockout. The count and insert run in one short
 * transaction guarded by a per-key advisory lock, so concurrent requests
 * cannot both slip under the limit.
 */

export type VerificationChannel = "email" | "sms";

export type SendCheckResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds?: number };

export const MAX_SENDS_PER_WINDOW = 3;
export const WINDOW_MS = 60 * 60 * 1000;

export const checkAndRecordSend = async (
  channel: VerificationChannel,
  key: string,
): Promise<SendCheckResult> =>
  prisma.$transaction(async (tx) => {
    const now = Date.now();
    const since = new Date(now - WINDOW_MS);

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${channel}:${key}`}))`;

    const where =
      channel === "email"
        ? { channel, userId: key, sentAt: { gt: since } }
        : {
            channel,
            sentAt: { gt: since },
            user: { verificationPhoneNumber: key },
          };

    const recent = await tx.verificationSendLog.findMany({
      where,
      orderBy: { sentAt: "asc" },
      select: { sentAt: true },
    });

    if (recent.length >= MAX_SENDS_PER_WINDOW) {
      // The oldest row in the window that must age out to free a slot.
      const blocking = recent[recent.length - MAX_SENDS_PER_WINDOW];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((blocking.sentAt.getTime() + WINDOW_MS - now) / 1000),
      );
      return { allowed: false, retryAfterSeconds };
    }

    // The log row needs an owning Account. For sms, use an Account that holds
    // the number; with none, there is nothing to attribute or count against.
    const ownerId =
      channel === "email"
        ? key
        : (
            await tx.user.findFirst({
              where: { verificationPhoneNumber: key },
              select: { id: true },
            })
          )?.id;

    if (ownerId) {
      await tx.verificationSendLog.create({ data: { userId: ownerId, channel } });
    }

    return { allowed: true };
  });
