import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RUNS = 100;

interface PhoneRow {
  id: string;
  userId: string;
  preludeVerificationId: string;
  status: string;
  createdAt: Date;
}

const state = vi.hoisted(() => ({
  session: { user: { id: "u1" } } as { user: { id: string } } | null,
  user: null as {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    phoneVerified: boolean;
    verificationPhoneNumber: string | null;
  } | null,
  phoneRows: [] as {
    id: string;
    userId: string;
    preludeVerificationId: string;
    status: string;
    createdAt: Date;
  }[],
  writes: 0,
  welcomeMarkers: [] as string[],
  rateAllowed: true,
  prismaFailure: null as string | null,
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn(async () => state.session) } },
}));

vi.mock("@/lib/authz", () => ({ resolveRole: vi.fn(async () => "caregiver") }));

vi.mock("@/lib/verification-rate-limit", () => ({
  checkAndRecordSend: vi.fn(async () =>
    state.rateAllowed ? { allowed: true } : { allowed: false, retryAfterSeconds: 120 },
  ),
}));

vi.mock("@/lib/prisma", () => {
  const phoneVerification = {
    findFirst: vi.fn(async () => {
      if (state.prismaFailure) throw new Error(state.prismaFailure);
      const rows = state.phoneRows
        .filter((row) => row.status !== "superseded")
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return rows[0] ? { ...rows[0] } : null;
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: { status: string } }) => {
      state.writes += 1;
      const row = state.phoneRows.find((r) => r.id === where.id);
      if (row) row.status = data.status;
    }),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { userId: string; preludeVerificationId: { not: string }; status: { in: string[] } };
        data: { status: string };
      }) => {
        state.writes += 1;
        for (const row of state.phoneRows)
          if (
            row.userId === where.userId &&
            row.preludeVerificationId !== where.preludeVerificationId.not &&
            where.status.in.includes(row.status)
          )
            row.status = data.status;
      },
    ),
    upsert: vi.fn(
      async ({
        where,
        create,
        update,
      }: {
        where: { preludeVerificationId: string };
        create: { userId: string; preludeVerificationId: string; status: string };
        update: { status: string };
      }) => {
        state.writes += 1;
        const existing = state.phoneRows.find((r) => r.preludeVerificationId === where.preludeVerificationId);
        if (existing) existing.status = update.status;
        else state.phoneRows.push({ id: `row-${state.phoneRows.length}`, createdAt: new Date(), ...create });
      },
    ),
  };
  const user = {
    findUnique: vi.fn(async () => (state.user ? { ...state.user } : null)),
    update: vi.fn(async ({ data }: { data: { phoneVerified?: boolean } }) => {
      state.writes += 1;
      if (state.user) Object.assign(state.user, data);
    }),
  };
  const tx = {
    $executeRaw: vi.fn(async () => 0),
    user,
    phoneVerification,
    verificationSendLog: {
      findFirst: vi.fn(async ({ where }: { where: { userId: string } }) =>
        state.welcomeMarkers.includes(where.userId) ? { id: "m" } : null,
      ),
      create: vi.fn(async ({ data }: { data: { userId: string } }) => {
        state.welcomeMarkers.push(data.userId);
      }),
    },
  };
  return {
    prisma: {
      user,
      phoneVerification,
      verification: { deleteMany: vi.fn(async () => ({ count: 0 })) },
      $transaction: async (arg: unknown) =>
        typeof arg === "function" ? (arg as (t: typeof tx) => unknown)(tx) : Promise.all(arg as unknown[]),
    },
  };
});

import {
  checkPhoneVerificationCode,
  getVerificationStatus,
  resendVerificationEmail,
  sendPhoneVerificationCode,
} from "@/app/actions/verification";
import { SMS_BLOCKED_MESSAGE, TOO_MANY_CODES_MESSAGE, WAIT_BEFORE_RESEND_MESSAGE } from "@/lib/verification-service";

const INCORRECT = "That code is incorrect or has expired";
const originalEnv = { ...process.env };
const FAKE_PHONE = "+15555550123";

let preludeCalls: string[] = [];
let emailCalls: string[] = [];
let logged: string[] = [];

type PreludeBehavior = (url: string, init: RequestInit) => Response | Promise<Response>;
let preludeBehavior: PreludeBehavior = () => new Response("{}", { status: 500 });
let emailStatus = 200;

const installFetch = () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url.startsWith("https://api.resend.com")) {
        emailCalls.push(String(init.body));
        return new Response("{}", { status: emailStatus });
      }
      preludeCalls.push(url);
      return preludeBehavior(url, init);
    }),
  );
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

const seedUser = (overrides: Partial<NonNullable<typeof state.user>> = {}) => {
  state.user = {
    id: "u1",
    name: "Test User",
    email: "u1@example.test",
    emailVerified: false,
    phoneVerified: false,
    verificationPhoneNumber: FAKE_PHONE,
    ...overrides,
  };
};

const seedPhoneRow = (status: string) => {
  const row: PhoneRow = {
    id: "row-0",
    userId: "u1",
    preludeVerificationId: "ver_fake_1",
    status,
    createdAt: new Date(),
  };
  state.phoneRows = [row];
};

const codeArb = fc.stringMatching(/^\d{6}$/);

beforeEach(() => {
  state.session = { user: { id: "u1" } };
  state.phoneRows = [];
  state.writes = 0;
  state.welcomeMarkers = [];
  state.rateAllowed = true;
  state.prismaFailure = null;
  preludeCalls = [];
  emailCalls = [];
  logged = [];
  emailStatus = 200;
  preludeBehavior = () => new Response("{}", { status: 500 });
  seedUser();
  process.env.PRELUDE_API_KEY = "pk_fake_prelude_key";
  process.env.RESEND_API_KEY = "re_fake_key_for_tests_only";
  process.env.RESEND_FROM_EMAIL = "Mabel <noreply@example.test>";
  process.env.APP_BASE_URL = "https://app.example.test";
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    logged.push(args.map(String).join(" "));
  });
  installFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.env = { ...originalEnv };
});

describe("Feature: registration-phone-email-verification, Property 11: Prelude check statuses map to verification state correctly", () => {
  // **Validates: Requirements 3.5, 3.6, 10.4**
  it("sets phoneVerified only for success and shows the fixed message otherwise", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("success", "failure", "expired_or_not_found", "transaction_missing", "unknown_status"),
        codeArb,
        async (status, code) => {
          seedUser({ phoneVerified: false });
          seedPhoneRow("pending");
          state.writes = 0;
          preludeBehavior = () => json({ id: "vrf_fake_1", status });

          const response = await checkPhoneVerificationCode(code);

          const success = status === "success";
          expect(state.user?.phoneVerified).toBe(success);
          if (success) {
            expect(response).toEqual({ ok: true });
            expect(state.phoneRows[0].status).toBe("verified");
          } else {
            expect(response).toEqual({ ok: false, message: INCORRECT });
            expect(state.user?.phoneVerified).toBe(false);
            expect(state.user?.emailVerified).toBe(false);
          }
        },
      ),
      { numRuns: RUNS },
    );
  });

  it("keeps an already-verified account verified without calling Prelude", async () => {
    await fc.assert(
      fc.asyncProperty(codeArb, async (code) => {
        seedUser({ phoneVerified: true });
        preludeCalls = [];
        expect(await checkPhoneVerificationCode(code)).toEqual({ ok: true });
        expect(state.user?.phoneVerified).toBe(true);
        expect(preludeCalls).toHaveLength(0);
      }),
      { numRuns: RUNS },
    );
  });
});

describe("Feature: registration-phone-email-verification, Property 12: An exhausted verification accepts no further checks", () => {
  // **Validates: Requirements 3.7**
  it("rejects every later code locally without calling Prelude", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.oneof(codeArb, fc.string()), { minLength: 1, maxLength: 6 }), async (codes) => {
        seedUser();
        seedPhoneRow("pending");
        preludeCalls = [];
        preludeBehavior = () => json({ code: "too_many_checks" }, 429, { "Retry-After": "300" });

        // Prelude reports too_many_checks on the first real check...
        const first = await checkPhoneVerificationCode("123456");
        expect(first).toMatchObject({ ok: false, retryAfterSeconds: 300 });
        expect(state.phoneRows[0].status).toBe("exhausted");
        expect(preludeCalls).toHaveLength(1);

        // ...after which no code, valid or not, reaches Prelude.
        preludeBehavior = () => json({ status: "success" });
        for (const code of codes) {
          const response = await checkPhoneVerificationCode(code);
          expect(response.ok).toBe(false);
        }
        expect(preludeCalls).toHaveLength(1);
        expect(state.user?.phoneVerified).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });
});

describe("Feature: registration-phone-email-verification, Property 28: A welcome-email send failure never un-verifies the account or surfaces an error", () => {
  // **Validates: Requirements 6.3**
  it("returns plain success and keeps the account verified when the welcome email fails", async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(500, 422, 429), codeArb, async (status, code) => {
        seedUser({ emailVerified: true, phoneVerified: false });
        seedPhoneRow("pending");
        state.welcomeMarkers = [];
        emailStatus = status;
        emailCalls = [];
        preludeBehavior = () => json({ id: "vrf_fake_1", status: "success" });

        const response = await checkPhoneVerificationCode(code);

        expect(response).toEqual({ ok: true });
        expect(state.user).toMatchObject({ emailVerified: true, phoneVerified: true });
        expect(emailCalls).toHaveLength(1);
      }),
      { numRuns: RUNS },
    );
  });
});

describe("Feature: registration-phone-email-verification, Property 29: Verification actions require the caller's own session", () => {
  // **Validates: Requirements 7.3**
  it("rejects every action without a session and changes nothing", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("resend", "send", "check", "status"),
        fc.oneof(codeArb, fc.string()),
        async (action, code) => {
          state.session = null;
          seedUser();
          seedPhoneRow("pending");
          state.writes = 0;
          preludeCalls = [];
          emailCalls = [];
          const before = JSON.stringify(state.user);

          if (action === "status") {
            expect(await getVerificationStatus()).toEqual({
              emailVerified: false,
              phoneVerified: false,
              maskedPhone: "",
            });
          } else {
            const response =
              action === "resend"
                ? await resendVerificationEmail()
                : action === "send"
                  ? await sendPhoneVerificationCode()
                  : await checkPhoneVerificationCode(code);
            expect(response.ok).toBe(false);
          }

          expect(JSON.stringify(state.user)).toBe(before);
          expect(state.writes).toBe(0);
          expect(preludeCalls).toHaveLength(0);
          expect(emailCalls).toHaveLength(0);
        },
      ),
      { numRuns: RUNS },
    );
  });
});

describe("action-level Prelude and rate-limit surfacing (Requirements 3.8-3.11)", () => {
  // **Validates: Requirements 3.5, 3.6, 3.7**
  it("surfaces the Prelude Retry-After wait and the fixed wait message", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 3600 }), async (seconds) => {
        preludeCalls = [];
        preludeBehavior = () =>
          json({ code: "rate_limited" }, 429, { "Retry-After": String(seconds) });

        const response = await sendPhoneVerificationCode();

        expect(response).toEqual({
          ok: false,
          message: WAIT_BEFORE_RESEND_MESSAGE,
          retryAfterSeconds: seconds,
        });
        expect(state.phoneRows).toHaveLength(0);
      }),
      { numRuns: RUNS },
    );
  });

  it("reports a blocked number with the fixed message and keeps the account unchanged", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("blocked", "challenged"),
        fc.string({ maxLength: 40 }),
        async (status, reason) => {
          preludeBehavior = () => json({ id: "vrf_x", status, reason });

          const response = await sendPhoneVerificationCode();

          expect(response).toEqual({ ok: false, message: SMS_BLOCKED_MESSAGE, blocked: true });
          expect(state.user?.phoneVerified).toBe(false);
          expect(state.phoneRows).toHaveLength(0);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it("reuses the local row when a resend returns the same id and supersedes it when the id differs", async () => {
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^vrf_[a-z0-9]{6,12}$/), async (otherId) => {
        state.phoneRows = [];
        preludeBehavior = () => json({ id: "vrf_same", status: "success" });
        expect(await sendPhoneVerificationCode()).toEqual({ ok: true });
        expect(await sendPhoneVerificationCode()).toEqual({ ok: true });
        expect(state.phoneRows).toHaveLength(1);
        expect(state.phoneRows[0]).toMatchObject({ preludeVerificationId: "vrf_same", status: "pending" });

        fc.pre(otherId !== "vrf_same");
        preludeBehavior = () => json({ id: otherId, status: "retry" });
        expect(await sendPhoneVerificationCode()).toEqual({ ok: true });
        expect(state.phoneRows).toHaveLength(2);
        expect(state.phoneRows[0].status).toBe("superseded");
        expect(state.phoneRows[1]).toMatchObject({ preludeVerificationId: otherId, status: "pending" });
      }),
      { numRuns: RUNS },
    );
  });

  it("rejects an over-limit send with the fixed message and makes no Prelude call", async () => {
    state.rateAllowed = false;
    preludeCalls = [];
    expect(await sendPhoneVerificationCode()).toEqual({
      ok: false,
      message: TOO_MANY_CODES_MESSAGE,
    });
    expect(TOO_MANY_CODES_MESSAGE).toBe("Too many codes requested. Try again later.");
    expect(preludeCalls).toHaveLength(0);
  });

  it("rejects an over-limit email resend with the fixed message and sends nothing", async () => {
    state.rateAllowed = false;
    expect(await resendVerificationEmail()).toEqual({ ok: false, message: TOO_MANY_CODES_MESSAGE });
    expect(emailCalls).toHaveLength(0);
  });
});

describe("Feature: registration-phone-email-verification, Property 32: secrets never appear in logs or returned values (action failure paths)", () => {
  // **Validates: Requirements 7.5, 10.4**
  it("never leaks the API key, the submitted code or the Prelude response body", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^sk_[A-Za-z0-9]{24,32}$/),
        codeArb,
        fc.constantFrom("status500", "throws", "bad-body", "db-throws"),
        async (apiKey, code, mode) => {
          logged = [];
          seedUser();
          seedPhoneRow("pending");
          state.prismaFailure = null;
          process.env.PRELUDE_API_KEY = apiKey;
          const sentinel = `sentinel-${apiKey}`;
          preludeBehavior = () => {
            if (mode === "throws") throw new Error(`socket closed ${apiKey} ${code}`);
            if (mode === "bad-body") return json({ status: sentinel });
            return new Response(`{"error":"${sentinel}"}`, { status: 500 });
          };
          if (mode === "db-throws") state.prismaFailure = `db down ${apiKey} ${code}`;

          const responses = [
            await checkPhoneVerificationCode(code),
            await sendPhoneVerificationCode(),
          ];

          const haystack = JSON.stringify(responses) + logged.join("\n");
          expect(haystack).not.toContain(apiKey);
          expect(haystack).not.toContain(sentinel);
          expect(haystack).not.toContain(code);
          expect(state.user?.phoneVerified).toBe(false);
          expect(responses[0].ok).toBe(false);
        },
      ),
      { numRuns: RUNS },
    );
  });
});
