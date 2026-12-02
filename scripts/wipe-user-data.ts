/**
 * One-time, manual data wipe. Deletes every `user` row and everything rooted
 * at it so registration with verification can be tested from an empty database.
 *
 * Usage (never wired into npm lifecycle scripts, CI, Docker or app startup):
 *   tsx scripts/wipe-user-data.ts --confirm=<db-name> [--remote-target=<host>]
 *     [--production-confirm=<phrase>] [--dry-run] [--include-reference-data]
 *
 * Configuration comes only from the process environment (DATABASE_URL_POOLED or
 * DATABASE_URL, NODE_ENV / APP_ENV / VERCEL_ENV). This file never opens `.env`
 * files; export the variables in your shell before running it.
 */
import { createInterface } from "node:readline/promises";

/** Tables rooted at `user`, children first so each delete respects its FKs. */
export const USER_TABLES = [
  "processed_tool_call",
  "flagged_event",
  "call_session",
  "call_report",
  "call_record",
  "care_link",
  "caregiver_contact_number",
  "known_contact",
  "blocked_number",
  "consent_record",
  "protection_number",
  "senior_preferences",
  "partner_membership",
  "subscription",
  "billing_account",
  "phone_verification",
  "verification_send_log",
  "verification",
  "session",
  "account",
  "senior_profile",
  "caregiver_profile",
  "partner_profile",
  "user",
] as const;

/** Reference data kept unless --include-reference-data is passed. */
export const REFERENCE_TABLES = [
  "retention_config",
  "processed_webhook_event",
] as const;

export const LOCAL_HOSTS: readonly string[] = [
  "localhost",
  "127.0.0.1",
  "db", // Docker Compose database service
];

export const PRODUCTION_PHRASE = "WIPE PRODUCTION DATA";

export interface WipeArgs {
  confirm: string | null;
  remoteTarget: string | null;
  productionConfirm: string | null;
  dryRun: boolean;
  includeReferenceData: boolean;
}

export interface WipeTarget {
  host: string;
  port: string;
  database: string;
}

/** Minimal database surface the wipe needs; implemented by Prisma and by fakes. */
export interface WipeTx {
  count: (table: string) => Promise<number>;
  deleteAll: (table: string) => Promise<number>;
}

export interface WipeClient extends WipeTx {
  transaction: <T>(fn: (tx: WipeTx) => Promise<T>) => Promise<T>;
}

export interface WipeIo {
  log: (line: string) => void;
  /** Asks the operator to type the database name; returns what they typed. */
  prompt: (question: string) => Promise<string>;
}

export interface WipeResult {
  exitCode: 0 | 1;
  deleted: Record<string, number>;
  reason?: string;
}

export const parseArgs = (argv: readonly string[]): WipeArgs => {
  const args: WipeArgs = {
    confirm: null,
    remoteTarget: null,
    productionConfirm: null,
    dryRun: false,
    includeReferenceData: false,
  };
  for (const arg of argv) {
    if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--include-reference-data") args.includeReferenceData = true;
    else if (arg.startsWith("--confirm=")) args.confirm = arg.slice("--confirm=".length);
    else if (arg.startsWith("--remote-target="))
      args.remoteTarget = arg.slice("--remote-target=".length);
    else if (arg.startsWith("--production-confirm="))
      args.productionConfirm = arg.slice("--production-confirm=".length);
    else throw new Error(`Unknown argument: ${arg.split("=")[0]}`);
  }
  return args;
};

/**
 * Extracts host, port and database name. The password and user are dropped, and
 * parse errors never echo the connection string.
 */
export const redactConnectionString = (connectionString: string): WipeTarget => {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("Database URL is not a valid connection string.");
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!url.hostname || !database)
    throw new Error("Database URL must include a host and a database name.");
  return { host: url.hostname, port: url.port, database };
};

export const isProduction = (env: NodeJS.ProcessEnv): boolean =>
  [env.NODE_ENV, env.APP_ENV, env.VERCEL_ENV].some(
    (value) => value?.toLowerCase() === "production",
  );

/** Returns a refusal reason, or null when every gate passes. */
export const checkGuards = (
  args: WipeArgs,
  target: WipeTarget,
  env: NodeJS.ProcessEnv,
): string | null => {
  if (!args.confirm) return "Missing --confirm=<database-name>.";
  if (args.confirm !== target.database)
    return "--confirm does not match the target database name.";

  const isLocal = LOCAL_HOSTS.includes(target.host.toLowerCase());
  const remoteNamed = args.remoteTarget === target.host;
  if (!isLocal && !remoteNamed)
    return `Host "${target.host}" is not local. Pass --remote-target=${target.host} to run against it.`;
  if (args.remoteTarget !== null && !remoteNamed)
    return "--remote-target does not match the target host.";

  if (isProduction(env)) {
    if (!remoteNamed)
      return "Production environment: --remote-target=<host> is required.";
    if (args.productionConfirm !== PRODUCTION_PHRASE)
      return `Production environment: pass --production-confirm="${PRODUCTION_PHRASE}".`;
  }
  return null;
};

export const tablesToWipe = (includeReferenceData: boolean): string[] => [
  ...USER_TABLES,
  ...(includeReferenceData ? REFERENCE_TABLES : []),
];

const countAll = async (
  db: WipeTx,
  tables: readonly string[],
): Promise<Record<string, number>> => {
  const counts: Record<string, number> = {};
  for (const table of tables) counts[table] = await db.count(table);
  return counts;
};

export const printBanner = (
  io: WipeIo,
  target: WipeTarget,
  counts: Record<string, number>,
  args: WipeArgs,
): void => {
  io.log(`Target host: ${target.host}${target.port ? `:${target.port}` : ""}`);
  io.log(`Target database: ${target.database}`);
  io.log(args.dryRun ? "Mode: dry run (no changes)" : "Mode: DELETE");
  io.log("Rows to delete:");
  for (const [table, count] of Object.entries(counts))
    io.log(`  ${table}: ${count}`);
};

export const wipeUserData = async (
  db: WipeClient,
  args: WipeArgs,
  tables: readonly string[],
): Promise<Record<string, number>> =>
  db.transaction(async (tx) => {
    const deleted: Record<string, number> = {};
    for (const table of tables) deleted[table] = await tx.deleteAll(table);
    // Throwing here rolls the whole transaction back.
    if ((await tx.count("user")) !== 0)
      throw new Error("The user table is not empty after the wipe.");
    return deleted;
  });

export interface RunWipeOptions {
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  io: WipeIo;
  /** Called only after every static guard passes, so refusals never connect. */
  connect: () => Promise<WipeClient>;
}

export const runWipe = async (options: RunWipeOptions): Promise<WipeResult> => {
  const { argv, env, io, connect } = options;
  const refuse = (reason: string): WipeResult => {
    io.log(`Refused: ${reason}`);
    return { exitCode: 1, deleted: {}, reason };
  };

  let args: WipeArgs;
  let target: WipeTarget;
  try {
    args = parseArgs(argv);
    const url = env.DATABASE_URL_POOLED ?? env.DATABASE_URL;
    if (!url) return refuse("DATABASE_URL is not set in the process environment.");
    target = redactConnectionString(url);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : "Invalid input.");
  }

  const guard = checkGuards(args, target, env);
  if (guard) return refuse(guard);

  const tables = tablesToWipe(args.includeReferenceData);
  const db = await connect();
  const counts = await countAll(db, tables);
  printBanner(io, target, counts, args);

  if (args.dryRun) {
    io.log("Dry run complete. Nothing was deleted.");
    return { exitCode: 0, deleted: counts };
  }

  const typed = await io.prompt(
    `Type the database name (${target.database}) to confirm deletion: `,
  );
  if (typed.trim() !== target.database)
    return refuse("Typed database name did not match. Nothing was deleted.");

  const deleted = await wipeUserData(db, args, tables);
  io.log("Deleted rows:");
  for (const [table, count] of Object.entries(deleted))
    io.log(`  ${table}: ${count}`);
  io.log("Confirmed: the user table is empty.");
  return { exitCode: 0, deleted };
};

/** Thin CLI entry. Imported lazily so tests never load Prisma or touch a database. */
const main = async (): Promise<void> => {
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { PrismaClient } = await import("@/generated/prisma/client");

  let prisma: InstanceType<typeof PrismaClient> | null = null;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const result = await runWipe({
      argv: process.argv.slice(2),
      env: process.env,
      io: {
        log: (line) => console.log(line),
        prompt: (question) => rl.question(question),
      },
      connect: async () => {
        const client = new PrismaClient({
          adapter: new PrismaPg({
            connectionString:
              process.env.DATABASE_URL_POOLED ?? process.env.DATABASE_URL,
          }),
        });
        prisma = client;
        // Table names come only from the constants above, never from input.
        const toDb = (
          runner: Pick<typeof client, "$queryRawUnsafe" | "$executeRawUnsafe">,
        ): WipeTx => ({
          count: async (table) => {
            const rows = await runner.$queryRawUnsafe<{ n: number }[]>(
              `SELECT COUNT(*)::int AS n FROM "${table}"`,
            );
            return rows[0]?.n ?? 0;
          },
          deleteAll: (table) => runner.$executeRawUnsafe(`DELETE FROM "${table}"`),
        });
        return {
          ...toDb(client),
          transaction: (fn) =>
            client.$transaction((tx) => fn(toDb(tx)), { timeout: 60_000 }),
        };
      },
    });
    process.exitCode = result.exitCode;
  } finally {
    rl.close();
    await (prisma as { $disconnect: () => Promise<void> } | null)?.$disconnect();
  }
};

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/wipe-user-data.ts")) {
  main().catch((error: unknown) => {
    // Message only: connection errors can embed the URL.
    console.error("Wipe failed:", error instanceof Error ? error.name : "error");
    process.exitCode = 1;
  });
}
