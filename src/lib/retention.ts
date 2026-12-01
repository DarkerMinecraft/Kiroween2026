import { prisma } from "@/lib/prisma";

/**
 * Call_Record retention logic.
 *
 * Requirement 7.7: each Call_Record is retained for a configurable retention
 * period in whole days, ranging 1..3650 and defaulting to 365 when no value is
 * configured. Requirement 7.8: a Call_Record whose age exceeds the configured
 * period is deleted.
 *
 * The decision logic here is kept free of the HTTP layer so it can be unit
 * tested directly (task 16.2): `resolveRetentionDays` is pure, and
 * `deleteExpiredCallRecords` takes an injectable `now` and optional client.
 */

/** Minimum configurable retention window, in whole days. */
export const MIN_RETENTION_DAYS = 1;

/** Maximum configurable retention window, in whole days. */
export const MAX_RETENTION_DAYS = 3650;

/** Retention window applied when no valid value is configured. */
export const DEFAULT_RETENTION_DAYS = 365;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** The shape of the stored retention configuration this module depends on. */
export interface RetentionConfigInput {
  retentionDays: number;
}

/** Summary of a retention sweep. */
export interface RetentionResult {
  retentionDays: number;
  cutoff: Date;
  /** Call_Records deleted (their CallReport summaries cascade with them). */
  deletedCount: number;
  /** Flagged_Events deleted. */
  deletedFlaggedEvents: number;
  /** ProcessedToolCall ledger rows deleted. */
  deletedToolCalls: number;
  /** Call_Sessions deleted (this also removes `whisperBusyUntil` and the other per-call state). */
  deletedSessions: number;
}

type CountResult = Promise<{ count: number }>;

/** Minimal client surface the deletion step needs (eases testing). */
export interface RetentionPrismaClient {
  callSession: {
    findMany: (args: {
      where: {
        OR: [
          { createdAt: { lt: Date } },
          { callRecord: { startedAt: { lt: Date } } },
        ];
      };
      select: { id: true };
    }) => Promise<{ id: string }[]>;
    deleteMany: (args: { where: { id: { in: string[] } } }) => CountResult;
  };
  flaggedEvent: {
    deleteMany: (args: {
      where: { callSessionId: { in: string[] } };
    }) => CountResult;
  };
  processedToolCall: {
    deleteMany: (args: {
      where: {
        OR: [
          { callSessionId: { in: string[] } },
          { processedAt: { lt: Date } },
        ];
      };
    }) => CountResult;
  };
  callRecord: {
    deleteMany: (args: {
      where: { startedAt: { lt: Date } };
    }) => CountResult;
  };
}

/**
 * Resolves the effective retention window in whole days.
 *
 * Returns {@link DEFAULT_RETENTION_DAYS} when the config is absent or its value
 * is not a usable integer, and clamps any configured value into the inclusive
 * 1..3650 range.
 */
export const resolveRetentionDays = (
  config: RetentionConfigInput | null | undefined,
): number => {
  if (!config) return DEFAULT_RETENTION_DAYS;

  const { retentionDays } = config;
  if (!Number.isFinite(retentionDays)) return DEFAULT_RETENTION_DAYS;

  const whole = Math.trunc(retentionDays);
  if (whole < MIN_RETENTION_DAYS) return MIN_RETENTION_DAYS;
  if (whole > MAX_RETENTION_DAYS) return MAX_RETENTION_DAYS;

  return whole;
};

/**
 * Computes the deletion cutoff: Call_Records started strictly before this
 * instant have exceeded the retention window and are eligible for deletion.
 */
export const retentionCutoff = (now: Date, retentionDays: number): Date =>
  new Date(now.getTime() - retentionDays * MS_PER_DAY);

/**
 * Reads the configured retention window and deletes every Call_Record whose
 * start timestamp precedes the computed cutoff.
 *
 * The `now` argument is injected so tests can pin the clock, and `client`
 * defaults to the shared Prisma singleton.
 */
export const deleteExpiredCallRecords = async (
  now: Date = new Date(),
  client: RetentionPrismaClient = prisma,
): Promise<RetentionResult> => {
  const config = await prisma.retentionConfig.findFirst();
  const retentionDays = resolveRetentionDays(config);
  const cutoff = retentionCutoff(now, retentionDays);

  // Requirement 14.7: the retention job covers summaries (CallReport, removed
  // with their CallRecord by cascade) and Flagged_Events. The per-call
  // Call_Session state (including whisperBusyUntil) and the ProcessedToolCall
  // ledger expire with the call too.
  //
  // Order matters for foreign keys:
  //  - ProcessedToolCall has no FK to CallSession, so it must be deleted
  //    while the session ids are still known, or the rows would be orphaned.
  //  - FlaggedEvent references CallSession (Cascade), so it goes before it.
  //  - CallSession references CallRecord (SetNull), so sessions go before
  //    records; otherwise they would outlive the call they belong to.
  //  - CallRecord last; its CallReport cascades.
  // A session is expired when it, or the CallRecord it is linked to, is
  // older than the cutoff. Sessions with no CallRecord expire on createdAt.
  const expiredSessions = await client.callSession.findMany({
    where: {
      OR: [
        { createdAt: { lt: cutoff } },
        { callRecord: { startedAt: { lt: cutoff } } },
      ],
    },
    select: { id: true },
  });
  const sessionIds = expiredSessions.map((session) => session.id);

  const toolCalls = await client.processedToolCall.deleteMany({
    where: {
      OR: [
        { callSessionId: { in: sessionIds } },
        { processedAt: { lt: cutoff } },
      ],
    },
  });
  const flaggedEvents = await client.flaggedEvent.deleteMany({
    where: { callSessionId: { in: sessionIds } },
  });
  const sessions = await client.callSession.deleteMany({
    where: { id: { in: sessionIds } },
  });
  const records = await client.callRecord.deleteMany({
    where: { startedAt: { lt: cutoff } },
  });

  return {
    retentionDays,
    cutoff,
    deletedCount: records.count,
    deletedFlaggedEvents: flaggedEvents.count,
    deletedToolCalls: toolCalls.count,
    deletedSessions: sessions.count,
  };
};
