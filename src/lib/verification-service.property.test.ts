import { createHash } from "node:crypto";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RUNS = 100;

interface UserRow {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  phoneVerified: boolean;
}

const state = vi.hoisted(() => ({
  verifications: [] as {
    id: string;
    identifier: string;
    value: string;
    expiresAt: Date;
    createdAt: Date;
  }[],
  users: new Map<
    string,
    { id: string; name: string; email: string; emailVerified: boolean; phoneVerified: boolean }
  >(),
  welcomeMarkers: [] as string[],
  role: "caregiver" as string | null,
}));

vi.mock("@/lib/prisma", () => {
  const verification = {
    deleteMany: vi.fn(async ({ where }: { where: { identifier?: string; id?: string } }) => {
      const before = state.verifications.length;
      state.verifications = state.verifications.filter(
        (row) =>
          !(
            (where.identifier !== undefined && row.identifier === where.identifier) ||
            (where.id !== undefined && row.id === where.id)
          ),
      );
      return { count: before - state.verifications.length };
    }),
    create: vi.fn(
      async ({ data }: { data: { id: string; identifier: string; value: string; expiresAt: Date } }) => {
        state.verifications.push({ ...data, createdAt: new Date() });
        return { id: data.id };
      },
    ),
    findMany: vi.fn(async ({ where }: { where: { identifier: string; expiresAt: { gt: Date } } }) =>
      state.verifications.filter(
        (row) => row.identifier === where.identifier && row.expiresAt > where.expiresAt.gt,
      ),
    ),
  };
  const tx = {
    $executeRaw: vi.fn(async () => 0),
    verification,
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const user = state.users.get(where.id);
        return user ? { ...user } : null;
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, boolean> }) => {
          Object.assign(state.users.get(where.id) ?? {}, data);
        },
      ),
    },
    verificationSendLog: {
      findFirst: vi.fn(async ({ where }: { where: { userId: string } }) =>
        state.welcomeMarkers.includes(where.userId) ? { id: "marker" } : null,
      ),
      create: vi.fn(async ({ data }: { data: { userId: string } }) => {
        state.welcomeMarkers.push(data.userId);
        return data;
      }),
    },
  };
  return {
    prisma: {
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
      verification,
      user: tx.user,
    },
  };
});

vi.mock("@/lib/verification-rate-limit", () => ({
  checkAndRecordSend: vi.fn(async () => ({ allowed: true })),
}));

vi.mock("@/lib/authz", () => ({
  resolveRole: vi.fn(async () => state.role),
}));

import {
  completeVerificationIfReady,
  confirmEmailToken,
  hashVerificationToken,
  issueEmailVerification,
  TOKEN_TTL_HOURS,
} from "@/lib/verification-service";
import { dashboardPathForRole } from "@/lib/role-routing";

const FAKE_RESEND_KEY = "re_fake_key_for_tests_only";
const originalEnv = { ...process.env };
let sentBodies: { to: string[]; subject: string; html: string; text: string }[] = [];
let logged: string[] = [];

const installFetch = (mode: "ok" | "status500" | "throws" = "ok") => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      if (mode === "throws") throw new Error(`network down ${FAKE_RESEND_KEY}`);
      sentBodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ id: "x" }), { status: mode === "ok" ? 200 : 500 });
    }),
  );
};

const tokenFromBody = (body: { text: string }): string => {
  const match = /token=([0-9a-f]+)/.exec(body.text);
  if (!match) throw new Error("no token in email");
  return match[1];
};

const addUser = (id: string, overrides: Partial<UserRow> = {}) => {
  const user: UserRow = {
    id,
    name: "Test User",
    email: `${id}@example.test`,
    emailVerified: false,
    phoneVerified: false,
    ...overrides,
  };
  state.users.set(id, user);
  return user;
};

beforeEach(() => {
  state.verifications = [];
  state.users = new Map();
  state.welcomeMarkers = [];
  state.role = "caregiver";
  sentBodies = [];
  logged = [];
  process.env.RESEND_API_KEY = FAKE_RESEND_KEY;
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
  vi.useRealTimers();
  process.env = { ...originalEnv };
});

const baseUrlArb = fc
  .tuple(
    fc.constantFrom("http", "https"),
    fc.stringMatching(/^[a-z][a-z0-9]{0,10}$/),
    fc.constantFrom("example.test", "example.org", "app.example.test"),
    fc.option(fc.integer({ min: 1024, max: 65535 }), { nil: undefined }),
  )
  .map(([scheme, sub, domain, port]) => `${scheme}://${sub}.${domain}${port ? `:${port}` : ""}`);

describe("Feature: registration-phone-email-verification, Property 5: Verification tokens are hashed, unpredictable, and time-bounded", () => {
  // **Validates: Requirements 2.3, 2.4**
  it("stores only a SHA-256 hash, never repeats a token, and expires 24 hours after creation", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 2, max: 12 }), async (count) => {
        state.verifications = [];
        sentBodies = [];
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
        for (let i = 0; i < count; i += 1) {
          const user = addUser(`user-${i}`);
          expect((await issueEmailVerification(user)).ok).toBe(true);
        }
        vi.useRealTimers();

        const tokens = sentBodies.map(tokenFromBody);
        expect(new Set(tokens).size).toBe(count);
        expect(state.verifications).toHaveLength(count);
        for (const row of state.verifications) {
          expect(tokens).not.toContain(row.value);
          expect(tokens.map(hashVerificationToken)).toContain(row.value);
          expect(row.value).toBe(
            createHash("sha256")
              .update(tokens[Number(row.identifier.split("-")[1])])
              .digest("hex"),
          );
          expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(
            TOKEN_TTL_HOURS * 3_600_000,
          );
        }
      }),
      { numRuns: RUNS },
    );
  });
});

describe("Feature: registration-phone-email-verification, Property 7: Resending an email invalidates prior tokens and issues exactly one new one", () => {
  // **Validates: Requirements 2.5, 2.6**
  it("leaves exactly one valid token, sends one email, and old tokens stop working", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 6 }), async (priorCount) => {
        state.verifications = [];
        sentBodies = [];
        const user = addUser("owner");
        const other = addUser("bystander");
        await issueEmailVerification(other);
        const bystanderRows = state.verifications.length;
        sentBodies = [];

        for (let i = 0; i < priorCount; i += 1) {
          state.verifications.push({
            id: `old-${i}`,
            identifier: user.id,
            value: hashVerificationToken(`old-token-${i}`),
            expiresAt: new Date(Date.now() + 3_600_000),
            createdAt: new Date(),
          });
        }

        expect((await issueEmailVerification(user)).ok).toBe(true);

        const own = state.verifications.filter((row) => row.identifier === user.id);
        expect(own).toHaveLength(1);
        expect(state.verifications.filter((row) => row.identifier === other.id)).toHaveLength(
          bystanderRows,
        );
        expect(sentBodies).toHaveLength(1);
        expect(own[0].value).toBe(hashVerificationToken(tokenFromBody(sentBodies[0])));

        if (priorCount > 0) {
          expect(await confirmEmailToken(user.id, "old-token-0")).toBe("invalid");
        }
        expect(await confirmEmailToken(user.id, tokenFromBody(sentBodies[0]))).toBe("verified");
      }),
      { numRuns: RUNS },
    );
  });
});

describe("Feature: registration-phone-email-verification, Property 26: The welcome email fires exactly once, only on the completing transition", () => {
  // **Validates: Requirements 6.1**
  it("sends once for either event ordering and for any number of repeated checks", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("email-first", "phone-first"),
        fc.integer({ min: 0, max: 4 }),
        fc.integer({ min: 0, max: 4 }),
        async (order, extraBefore, extraAfter) => {
          sentBodies = [];
          state.welcomeMarkers = [];
          const user = addUser("welcome-user");
          const first = order === "email-first" ? "emailVerified" : "phoneVerified";
          const second = order === "email-first" ? "phoneVerified" : "emailVerified";

          user[first] = true;
          for (let i = 0; i <= extraBefore; i += 1) {
            await completeVerificationIfReady(user.id);
          }
          expect(sentBodies).toHaveLength(0);

          user[second] = true;
          for (let i = 0; i <= extraAfter; i += 1) {
            await completeVerificationIfReady(user.id);
          }
          expect(sentBodies).toHaveLength(1);
        },
      ),
      { numRuns: RUNS },
    );
  });
});

describe("Feature: registration-phone-email-verification, Property 27: The welcome email links to the correct role dashboard", () => {
  // **Validates: Requirements 6.2**
  it("links to APP_BASE_URL plus the role's dashboard path", async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom("caregiver", "partner"), baseUrlArb, async (role, base) => {
        sentBodies = [];
        state.welcomeMarkers = [];
        state.role = role;
        process.env.APP_BASE_URL = base;
        addUser("link-user", { emailVerified: true, phoneVerified: true });

        await completeVerificationIfReady("link-user");

        expect(sentBodies).toHaveLength(1);
        const expected = `${base}${dashboardPathForRole(role)}`;
        expect(sentBodies[0].text).toContain(`\n${expected}\n`);
        expect(sentBodies[0].html).toContain(expected);
        expect(dashboardPathForRole("caregiver")).not.toBe(dashboardPathForRole("partner"));
      }),
      { numRuns: RUNS },
    );
  });
});

describe("Feature: registration-phone-email-verification, Property 28: A welcome-email send failure never un-verifies the account or surfaces an error", () => {
  // **Validates: Requirements 6.3**
  it("keeps both flags true and does not throw when the welcome send fails", async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom("status500", "throws"), async (mode) => {
        state.welcomeMarkers = [];
        installFetch(mode);
        const user = addUser("fail-user", { emailVerified: true, phoneVerified: true });

        await expect(completeVerificationIfReady(user.id)).resolves.toBe(true);

        expect(state.users.get(user.id)).toMatchObject({
          emailVerified: true,
          phoneVerified: true,
        });
      }),
      { numRuns: RUNS },
    );
  });
});

describe("Feature: registration-phone-email-verification, Property 30: Verification links always use the configured app origin", () => {
  // **Validates: Requirements 7.6**
  it("builds the link on APP_BASE_URL regardless of request host headers", async () => {
    await fc.assert(
      fc.asyncProperty(
        baseUrlArb,
        fc.constantFrom("", "/", "//"),
        fc.domain(),
        async (base, trailing, evilHost) => {
          sentBodies = [];
          process.env.APP_BASE_URL = `${base}${trailing}`;
          // The service takes no request input, so a hostile Host header cannot
          // reach it; the evil host is only used to assert it never appears.
          const user = addUser("origin-user");

          expect((await issueEmailVerification(user)).ok).toBe(true);

          const url = /https?:\/\/\S+token=[0-9a-f]+/.exec(sentBodies[0].text);
          expect(url).not.toBeNull();
          expect(new URL(url![0]).origin).toBe(new URL(base).origin);
          expect(sentBodies[0].text).not.toContain(evilHost);
        },
      ),
      { numRuns: RUNS },
    );
  });
});

describe("Feature: registration-phone-email-verification, Property 32: secrets never appear in logs or returned values (service failure paths)", () => {
  // **Validates: Requirements 7.5, 10.4**
  it("never leaks the API key or the verification token", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^re_[A-Za-z0-9]{20,32}$/),
        fc.constantFrom("status500", "throws", "unset-base", "missing-from"),
        async (apiKey, mode) => {
          sentBodies = [];
          logged = [];
          state.verifications = [];
          process.env.RESEND_API_KEY = apiKey;
          process.env.APP_BASE_URL = mode === "unset-base" ? "" : "https://app.example.test";
          if (mode === "missing-from") delete process.env.RESEND_FROM_EMAIL;
          else process.env.RESEND_FROM_EMAIL = "Mabel <noreply@example.test>";
          const captured: string[] = [];
          vi.stubGlobal(
            "fetch",
            vi.fn(async (_url: string, init: RequestInit) => {
              captured.push(JSON.parse(String(init.body)).text as string);
              if (mode === "throws") throw new Error(`boom ${apiKey}`);
              return new Response(`{"error":"${apiKey}"}`, { status: 500 });
            }),
          );
          const user = addUser("secret-user");

          const result = await issueEmailVerification(user);
          expect(result.ok).toBe(false);

          const tokens = captured
            .map((text) => /token=([0-9a-f]+)/.exec(text)?.[1])
            .filter((t): t is string => Boolean(t));
          const haystack = JSON.stringify(result) + logged.join("\n");
          expect(haystack).not.toContain(apiKey);
          for (const token of tokens) {
            expect(haystack).not.toContain(token);
            expect(haystack).not.toContain(hashVerificationToken(token));
          }
          // The failed send leaves no usable token behind.
          expect(state.verifications.filter((row) => row.identifier === user.id)).toHaveLength(0);
        },
      ),
      { numRuns: RUNS },
    );
  });
});
