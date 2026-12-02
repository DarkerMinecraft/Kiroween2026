import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  PRODUCTION_PHRASE,
  REFERENCE_TABLES,
  USER_TABLES,
  redactConnectionString,
  runWipe,
  tablesToWipe,
  type WipeClient,
  type WipeIo,
  type WipeTx,
} from "./wipe-user-data";

// Property tests for the one-time wipe script. They only ever use the in-memory
// FakeDb below, never Prisma and never a real connection. `.env` is not read;
// the only configuration is the fake URL each test builds itself.

const RUNS = { numRuns: 100 };
const ALL_TABLES = [...USER_TABLES, ...REFERENCE_TABLES];

/** Fails the test when a URL points at the database the environment configures. */
const assertNotRealDatabase = (url: string): void => {
  const real = process.env.DATABASE_URL_POOLED ?? process.env.DATABASE_URL;
  if (!real) return;
  try {
    const a = redactConnectionString(url);
    const b = redactConnectionString(real);
    if (a.host === b.host && a.database === b.database)
      throw new Error("Test target equals the real configured database.");
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Test target"))
      throw error;
    // The real URL was unparsable, so it cannot equal the fake one.
  }
};

interface FakeDb extends WipeClient {
  rows: Record<string, number>;
  deleteCalls: number;
  connectCount: number;
}

/** In-memory client. `failAfter` makes the Nth deleteAll throw (rolled back). */
const makeFakeDb = (
  seed: Record<string, number>,
  failAfter: number | null = null,
): FakeDb => {
  const db = {
    rows: { ...seed },
    deleteCalls: 0,
    connectCount: 0,
  } as FakeDb;
  const ops = (state: Record<string, number>): WipeTx => ({
    count: async (table) => state[table] ?? 0,
    deleteAll: async (table) => {
      db.deleteCalls += 1;
      if (failAfter !== null && db.deleteCalls > failAfter)
        throw new Error("injected failure");
      const n = state[table] ?? 0;
      state[table] = 0;
      return n;
    },
  });
  Object.assign(db, ops(db.rows));
  db.transaction = async (fn) => {
    const working = { ...db.rows };
    const result = await fn(ops(working));
    db.rows = working; // commit only on success
    return result;
  };
  // count/deleteAll outside a transaction must see the current rows
  db.count = async (table) => db.rows[table] ?? 0;
  return db;
};

const seedArb = fc
  .tuple(...ALL_TABLES.map(() => fc.integer({ min: 0, max: 50 })))
  .map((counts) =>
    Object.fromEntries(ALL_TABLES.map((table, i) => [table, counts[i]])),
  );

const dbNameArb = fc
  .stringMatching(/^[a-z][a-z0-9_]{2,15}$/)
  .map((s) => `wipe_test_${s}`);

const makeIo = (typed: string) => {
  const lines: string[] = [];
  const io: WipeIo = {
    log: (line) => lines.push(line),
    prompt: async () => typed,
  };
  return { io, lines };
};

const urlFor = (host: string, db: string, password = "pw") =>
  `postgresql://tester:${encodeURIComponent(password)}@${host}:5432/${db}`;

const run = async (
  db: FakeDb,
  url: string,
  argv: string[],
  typed: string,
  env: NodeJS.ProcessEnv = {} as NodeJS.ProcessEnv,
) => {
  assertNotRealDatabase(url);
  const { io, lines } = makeIo(typed);
  const result = await runWipe({
    argv,
    env: { ...env, DATABASE_URL: url },
    io,
    connect: async () => {
      db.connectCount += 1;
      return db;
    },
  });
  return { result, lines };
};

describe("wipe-user-data properties", () => {
  // Feature: registration-phone-email-verification, Property 33: The wipe script deletes exactly the configured tables and nothing else, atomically
  // **Validates: Requirements 9.1, 9.2, 9.10**
  it("Property 33: deletes exactly the configured tables, atomically", async () => {
    await fc.assert(
      fc.asyncProperty(
        seedArb,
        dbNameArb,
        fc.boolean(),
        fc.option(fc.integer({ min: 0, max: ALL_TABLES.length }), {
          nil: null,
        }),
        async (seed, name, includeRef, failAfter) => {
          const url = urlFor("localhost", name);
          const argv = [`--confirm=${name}`];
          if (includeRef) argv.push("--include-reference-data");
          const db = makeFakeDb(seed, failAfter);
          const wiped = tablesToWipe(includeRef);
          const planned = failAfter !== null && failAfter < wiped.length;

          if (planned) {
            await expect(run(db, url, argv, name)).rejects.toThrow();
            expect(db.rows).toEqual(seed); // rolled back, nothing deleted
            return;
          }
          const { result } = await run(db, url, argv, name);
          expect(result.exitCode).toBe(0);
          for (const table of USER_TABLES) expect(db.rows[table]).toBe(0);
          for (const table of REFERENCE_TABLES)
            expect(db.rows[table]).toBe(includeRef ? 0 : seed[table]);
        },
      ),
      RUNS,
    );
  });

  // Feature: registration-phone-email-verification, Property 34: The wipe script's confirmation gates hold for every invalid combination
  // **Validates: Requirements 9.4, 9.6, 9.7**
  it("Property 34: every invalid confirmation combination refuses and deletes nothing", async () => {
    const caseArb = fc.oneof(
      // Missing, empty, or wrong --confirm
      fc.record({
        kind: fc.constant("confirm"),
        confirm: fc.oneof(
          fc.constant(null),
          fc.constant(""),
          fc.string({ maxLength: 12 }),
        ),
      }),
      // Non-local host without a matching --remote-target
      fc.record({
        kind: fc.constant("remote"),
        remote: fc.oneof(
          fc.constant(null),
          fc.stringMatching(/^[a-z]{3,8}\.invalid$/),
        ),
      }),
      // Production without remote target or without the exact phrase
      fc.record({
        kind: fc.constant("production"),
        withRemote: fc.boolean(),
        phrase: fc.oneof(
          fc.constant(null),
          fc.string({ maxLength: 25 }).filter((s) => s !== PRODUCTION_PHRASE),
        ),
      }),
      // Prompt answer that does not match
      fc.record({
        kind: fc.constant("prompt"),
        typed: fc.string({ maxLength: 20 }),
      }),
    );

    await fc.assert(
      fc.asyncProperty(seedArb, dbNameArb, caseArb, async (seed, name, c) => {
        const db = makeFakeDb(seed);
        let host = "localhost";
        const argv: string[] = [];
        let typed = name;
        let env = {} as NodeJS.ProcessEnv;

        if (c.kind === "confirm") {
          if (c.confirm !== null) argv.push(`--confirm=${c.confirm}`);
          fc.pre(c.confirm !== name);
        } else if (c.kind === "remote") {
          host = "db-host.invalid";
          argv.push(`--confirm=${name}`);
          if (c.remote !== null) argv.push(`--remote-target=${c.remote}`);
          fc.pre(c.remote !== host);
        } else if (c.kind === "production") {
          env = { APP_ENV: "production" } as unknown as NodeJS.ProcessEnv;
          argv.push(`--confirm=${name}`);
          if (c.withRemote) {
            host = "db-host.invalid";
            argv.push(`--remote-target=${host}`);
          }
          if (c.phrase !== null)
            argv.push(`--production-confirm=${c.phrase}`);
          fc.pre(!c.withRemote || c.phrase !== PRODUCTION_PHRASE);
        } else {
          argv.push(`--confirm=${name}`);
          typed = c.typed;
          fc.pre(c.typed.trim() !== name);
        }

        const { result } = await run(db, urlFor(host, name), argv, typed, env);
        expect(result.exitCode).toBe(1);
        expect(db.deleteCalls).toBe(0);
        expect(db.rows).toEqual(seed);
      }),
      RUNS,
    );
  });

  // Feature: registration-phone-email-verification, Property 35: The wipe script's startup banner never prints the password and always prints accurate counts
  // **Validates: Requirements 9.5**
  it("Property 35: banner hides the password and prints accurate counts", async () => {
    await fc.assert(
      fc.asyncProperty(
        seedArb,
        dbNameArb,
        fc.stringMatching(/^[A-Za-z0-9]{8,20}$/),
        async (seed, name, suffix) => {
          const password = `Xq7_${suffix}`;
          const db = makeFakeDb(seed);
          const { lines } = await run(
            db,
            urlFor("localhost", name, password),
            [`--confirm=${name}`, "--dry-run"],
            name,
          );
          const output = lines.join("\n");
          expect(output).not.toContain(password);
          expect(output).not.toContain(encodeURIComponent(password));
          expect(output).toContain("localhost");
          expect(output).toContain(name);
          for (const table of USER_TABLES)
            expect(lines).toContain(`  ${table}: ${seed[table]}`);
        },
      ),
      RUNS,
    );
  });

  // Feature: registration-phone-email-verification, Property 36: Dry-run never changes data but reports the same counts a real run would
  // **Validates: Requirements 9.11**
  it("Property 36: dry-run changes nothing and reports the real run's counts", async () => {
    await fc.assert(
      fc.asyncProperty(seedArb, dbNameArb, async (seed, name) => {
        const url = urlFor("localhost", name);
        const dryDb = makeFakeDb(seed);
        const dry = await run(
          dryDb,
          url,
          [`--confirm=${name}`, "--dry-run"],
          name,
        );
        expect(dry.result.exitCode).toBe(0);
        expect(dryDb.rows).toEqual(seed);
        expect(dryDb.deleteCalls).toBe(0);

        const realDb = makeFakeDb(seed);
        const real = await run(realDb, url, [`--confirm=${name}`], name);
        expect(dry.result.deleted).toEqual(real.result.deleted);
      }),
      RUNS,
    );
  });

  // Feature: registration-phone-email-verification, Property 37: The completion summary matches what was actually deleted
  // **Validates: Requirements 9.9**
  it("Property 37: completion summary equals the pre-run counts", async () => {
    await fc.assert(
      fc.asyncProperty(seedArb, dbNameArb, async (seed, name) => {
        const db = makeFakeDb(seed);
        const { result, lines } = await run(
          db,
          urlFor("localhost", name),
          [`--confirm=${name}`],
          name,
        );
        expect(result.exitCode).toBe(0);
        const summary = lines.slice(lines.indexOf("Deleted rows:") + 1);
        for (const table of USER_TABLES) {
          expect(result.deleted[table]).toBe(seed[table]);
          expect(summary).toContain(`  ${table}: ${seed[table]}`);
        }
        expect(summary).toContain("Confirmed: the user table is empty.");
        expect(db.rows.user).toBe(0);
      }),
      RUNS,
    );
  });
});
