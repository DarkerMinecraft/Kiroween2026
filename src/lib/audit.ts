import { prisma } from "@/lib/prisma";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";

export type AuditAction =
  | "acceptance_recorded"
  | "consent_withdrawn"
  | "data_export"
  | "subscription_cancel_scheduled"
  | "subscription_cancel_cleared"
  | "account_deleted";

/** Either the shared client or an interactive-transaction client. */
export type PrismaClientOrTx = PrismaClient | Prisma.TransactionClient;

/**
 * Records a sensitive settings action for `userId`. Stores no secrets.
 * Pass a transaction client to make the event atomic with the action.
 */
export const recordAuditEvent = async (
  userId: string,
  action: AuditAction,
  client: PrismaClientOrTx = prisma,
): Promise<void> => {
  await client.auditEvent.create({ data: { userId, action } });
};
