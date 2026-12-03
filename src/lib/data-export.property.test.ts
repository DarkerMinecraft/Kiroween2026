// Feature: user-settings-privacy-subscription, Properties 6-8: Data export
// exclusions, scope and JSON round-trip.
import * as fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ROLES, type Role } from "@/lib/constants";

// ---------------------------------------------------------------------------
// In-memory fake database. Every stored record carries secret-looking fields
// (password hashes, tokens, codes, Stripe keys). The fake honours Prisma
// `select`, so a secret can only reach the export if the code selects it.
// Tables the export must never read (account, session, verification,
// phoneVerification) are absent, so touching one throws.
// ---------------------------------------------------------------------------

const SECRETS = [
  "SENTINEL-PASSWORD-HASH",
  "SENTINEL-SESSION-TOKEN",
  "SENTINEL-VERIFY-CODE",
  "SENTINEL-STRIPE-SECRET",
  "SENTINEL-PROVIDER-KEY",
] as const;

interface Db {
  users: Record<string, Record<string, unknown>>;
  acceptances: Array<Record<string, unknown>>;
  seniors: Array<Record<string, unknown>>;
  calls: Array<Record<string, unknown>>;
  caregivers: Array<Record<string, unknown>>;
  partners: Array<Record<string, unknown>>;
}

const db = vi.hoisted(
  () =>
    ({ users: {}, acceptances: [], seniors: [], calls: [], caregivers: [], partners: [] }) as Db,
);

type Spec = true | { select?: Record<string, Spec>; where?: { active?: boolean } };

const project = (value: unknown, spec: Spec): unknown => {
  if (spec === true || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    const rows = spec.where?.active === true ? value.filter((r) => r.active) : value;
    return rows.map((r) => project(r, { select: spec.select }));
  }
  if (value instanceof Date) return value;
  const out: Record<string, unknown> = {};
  for (const [key, sub] of Object.entries(spec.select ?? {}))
    out[key] = project((value as Record<string, unknown>)[key], sub);
  return out;
};

const select = (row: unknown, args: { select: Record<string, Spec> }) =>
  project(row, { select: args.select });

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUniqueOrThrow: vi.fn(async (args: { where: { id: string }; select: Record<string, Spec> }) => {
        const row = db.users[args.where.id];
        if (!row) throw new Error("not found");
        return select(row, args);
      }),
    },
    acceptanceRecord: {
      findMany: vi.fn(async (args: { where: { userId: string }; select: Record<string, Spec> }) =>
        db.acceptances.filter((a) => a.userId === args.where.userId).map((a) => select(a, args)),
      ),
    },
    seniorProfile: {
      findUnique: vi.fn(async (args: { where: { userId: string }; select: Record<string, Spec> }) => {
        const row = db.seniors.find((s) => s.userId === args.where.userId);
        return row ? select(row, args) : null;
      }),
    },
    callRecord: {
      findMany: vi.fn(async (args: { where: { seniorId: string }; select: Record<string, Spec> }) =>
        db.calls.filter((c) => c.seniorId === args.where.seniorId).map((c) => select(c, args)),
      ),
    },
    caregiverProfile: {
      findUnique: vi.fn(async (args: { where: { userId: string }; select: Record<string, Spec> }) => {
        const row = db.caregivers.find((c) => c.userId === args.where.userId);
        return row ? select(row, args) : null;
      }),
    },
    partnerProfile: {
      findUnique: vi.fn(async (args: { where: { userId: string }; select: Record<string, Spec> }) => {
        const row = db.partners.find((p) => p.userId === args.where.userId);
        return row ? select(row, args) : null;
      }),
    },
  },
}));

import { buildDataExport } from "@/lib/data-export";

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const word = fc.stringMatching(/^[A-Za-z0-9]{1,10}$/);
const date = fc
  .integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2030, 0, 1) })
  .map((ms) => new Date(ms));

interface SeniorSeed {
  hasPersonal: boolean;
  displayName: string | null;
  hasPrefs: boolean;
  hasConsent: boolean;
  withdrawn: boolean;
  known: number;
  blocked: number;
  calls: number;
  hasReport: boolean;
  flagged: number;
  score: number | null;
  at: Date;
}

const seniorSeed: fc.Arbitrary<SeniorSeed> = fc.record({
  hasPersonal: fc.boolean(),
  displayName: fc.option(word, { nil: null }),
  hasPrefs: fc.boolean(),
  hasConsent: fc.boolean(),
  withdrawn: fc.boolean(),
  known: fc.integer({ min: 0, max: 3 }),
  blocked: fc.integer({ min: 0, max: 3 }),
  calls: fc.integer({ min: 0, max: 3 }),
  hasReport: fc.boolean(),
  flagged: fc.integer({ min: 0, max: 2 }),
  score: fc.option(fc.integer({ min: 0, max: 100 }), { nil: null }),
  at: date,
});

/** Tag that prefixes every identifier owned by senior `i`; no tag prefixes another. */
const tag = (i: number) => `S${i}_`;

const seniorRow = (seed: SeniorSeed, i: number) => ({
  id: `senior-${i}`,
  userId: `user-senior-${i}`,
  personalNumber: seed.hasPersonal ? `${tag(i)}personal` : null,
  preferences: seed.hasPrefs
    ? {
        textSize: "large",
        contrastMode: "high",
        displayName: seed.displayName,
        showKnownContacts: true,
        showRecentCalls: false,
        apiKey: SECRETS[4],
      }
    : null,
  consent: seed.hasConsent
    ? { withdrawn: seed.withdrawn, consentedAt: seed.at, verificationCode: SECRETS[2] }
    : null,
  knownContacts: Array.from({ length: seed.known }, (_, n) => ({
    e164Number: `${tag(i)}known${n}`,
    displayName: seed.displayName,
  })),
  blockedNumbers: Array.from({ length: seed.blocked }, (_, n) => ({
    e164Number: `${tag(i)}blocked${n}`,
  })),
});

const callRows = (seed: SeniorSeed, i: number) =>
  Array.from({ length: seed.calls }, (_, n) => ({
    seniorId: `senior-${i}`,
    startedAt: seed.at,
    callerNumber: `${tag(i)}caller${n}`,
    disposition: "screened",
    report: seed.hasReport
      ? { statedPurpose: `${tag(i)}purpose`, riskCategory: "low", reasonText: "reason", token: SECRETS[1] }
      : null,
    callSession:
      seed.flagged > 0
        ? {
            flaggedEvents: Array.from({ length: seed.flagged }, (_, f) => ({
              redFlagSentence: `${tag(i)}flag${f}`,
              riskScore: seed.score,
            })),
          }
        : null,
  }));

const userRow = (id: string, name: string, username: string | null, at: Date) => ({
  name,
  email: `${id}@example.test`,
  username,
  createdAt: at,
  emailVerified: true,
  phoneVerified: false,
  password: SECRETS[0],
  accounts: [{ password: SECRETS[0], accessToken: SECRETS[4] }],
  sessions: [{ token: SECRETS[1] }],
  phoneVerification: { code: SECRETS[2] },
});

interface World {
  role: Role;
  requesterId: string;
  seniorCount: number;
  linkedIdx: number[];
  linkedNames: Array<string | null>;
}

const worldArb = fc
  .record({
    role: fc.constantFrom<Role>(ROLES.senior, ROLES.caregiver, ROLES.partner),
    seeds: fc.array(seniorSeed, { minLength: 1, maxLength: 4 }),
    name: word,
    username: fc.option(word, { nil: null }),
    at: date,
    contacts: fc.array(
      fc.record({ label: fc.option(word, { nil: null }), isPrimary: fc.boolean() }),
      { maxLength: 3 },
    ),
    hasBilling: fc.boolean(),
    subStates: fc.array(fc.constantFrom("active", "past_due", "canceled"), { maxLength: 3 }),
    linkActive: fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
    acceptances: fc.array(fc.record({ v: word, at: date }), { maxLength: 3 }),
    requesterSeniorIdx: fc.nat(3),
  })
  .map((g) => {
    db.users = {};
    db.acceptances = [];
    db.seniors = [];
    db.calls = [];
    db.caregivers = [];
    db.partners = [];

    g.seeds.forEach((seed, i) => {
      db.seniors.push(seedRow(seed, i));
      db.calls.push(...callRows(seed, i));
      db.users[`user-senior-${i}`] = userRow(`user-senior-${i}`, "Other", null, g.at);
    });

    const links = g.seeds.map((seed, i) => ({
      active: g.linkActive[i],
      senior: { preferences: seed.hasPrefs ? { displayName: seed.displayName } : null },
    }));
    const subs = g.subStates.map((state, n) => ({
      id: `sub-${n}`,
      stripeSubscriptionId: `sub_fake_${n}`,
      state,
      seniorId: null,
      partnerId: g.role === ROLES.partner ? "partner-1" : null,
      webhookSecret: SECRETS[3],
    }));
    const billing = g.hasBilling
      ? { stripeCustomerId: "cus_fake", stripeSecretKey: SECRETS[3], subscriptions: subs }
      : null;

    let requesterId: string;
    if (g.role === ROLES.senior) {
      requesterId = `user-senior-${g.requesterSeniorIdx % g.seeds.length}`;
    } else {
      requesterId = `user-${g.role}`;
      db.users[requesterId] = userRow(requesterId, g.name, g.username, g.at);
      if (g.role === ROLES.caregiver)
        db.caregivers.push({
          userId: requesterId,
          contactNumbers: g.contacts.map((c, n) => ({
            e164Number: `+1555000${n}`,
            ...c,
            verificationCode: SECRETS[2],
          })),
          billing,
          careLinks: links,
        });
      else
        db.partners.push({
          userId: requesterId,
          subscription: subs[0] ?? null,
          billing,
          memberships: links,
        });
    }
    db.users[requesterId] ??= userRow(requesterId, g.name, g.username, g.at);
    db.users[requesterId] = userRow(requesterId, g.name, g.username, g.at);
    db.acceptances = g.acceptances.map((a) => ({
      userId: requesterId,
      legalVersion: a.v,
      acceptedAt: a.at,
      documentSet: "terms",
      ipHash: SECRETS[4],
    }));

    const world: World = {
      role: g.role,
      requesterId,
      seniorCount: g.seeds.length,
      linkedIdx: links.flatMap((l, i) => (l.active ? [i] : [])),
      linkedNames: links.map((l) => l.senior.preferences?.displayName ?? null),
    };
    return world;
  });

const seedRow = (seed: SeniorSeed, i: number) => seniorRow(seed, i);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const allKeys = (value: unknown, out: string[] = []): string[] => {
  if (Array.isArray(value)) value.forEach((v) => allKeys(v, out));
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      allKeys(v, out);
    }
  return out;
};

const FORBIDDEN_KEY = /password|passwd|hash|token|secret|credential|api_?key|access_?key|^code$|verification/i;

const runs = { numRuns: 100 };

describe("buildDataExport properties", () => {
  beforeEach(() => vi.clearAllMocks());

  // **Validates: Requirements 6.5**
  it("Property 6: export never includes excluded fields", async () => {
    await fc.assert(
      fc.asyncProperty(worldArb, async (w) => {
        const result = await buildDataExport(w.requesterId, w.role);
        const json = JSON.stringify(result);
        for (const secret of SECRETS) expect(json).not.toContain(secret);
        expect(allKeys(result).filter((k) => FORBIDDEN_KEY.test(k))).toEqual([]);
      }),
      runs,
    );
  });

  // **Validates: Requirements 6.4, 6.7**
  it("Property 7: export scope matches the requesting User exactly", async () => {
    await fc.assert(
      fc.asyncProperty(worldArb, async (w) => {
        const result = await buildDataExport(w.requesterId, w.role);
        const json = JSON.stringify(result);

        if (w.role === ROLES.senior) {
          const own = Number(w.requesterId.replace("user-senior-", ""));
          const owned = (s: string) => s.startsWith(tag(own));
          expect(result.senior).toBeDefined();
          const s = result.senior!;
          expect(s.knownContacts.every((k) => owned(k.e164Number))).toBe(true);
          expect(s.blockedNumbers.every((b) => owned(b.e164Number))).toBe(true);
          expect(s.callRecords.every((c) => owned(c.callerNumber))).toBe(true);
          for (let i = 0; i < w.seniorCount; i++)
            if (i !== own) expect(json).not.toContain(tag(i));
          const expected = db.calls.filter((c) => c.seniorId === `senior-${own}`).length;
          expect(s.callRecords).toHaveLength(expected);
          expect(result.caregiver).toBeUndefined();
        } else {
          // Caregiver / Partner: no Senior call data at all, names of active links only.
          expect(result.senior).toBeUndefined();
          for (let i = 0; i < w.seniorCount; i++) expect(json).not.toContain(tag(i));
          expect(result.caregiver?.linkedSeniorNames).toHaveLength(w.linkedIdx.length);
          expect(result.caregiver?.linkedSeniorNames).toEqual(
            w.linkedIdx.map((i) => w.linkedNames[i] ?? "Linked senior"),
          );
        }
      }),
      runs,
    );
  });

  // **Validates: Requirements 6.12**
  it("Property 8: export round-trips through JSON", async () => {
    await fc.assert(
      fc.asyncProperty(worldArb, async (w) => {
        const result = await buildDataExport(w.requesterId, w.role);
        const first = JSON.stringify(result);
        const second = JSON.stringify(JSON.parse(first));
        expect(second).toBe(first);
        expect(JSON.parse(first)).toEqual(JSON.parse(JSON.stringify(result)));
      }),
      runs,
    );
  });

  it("reads nothing from credential tables (fake has none; a read would throw)", async () => {
    const w = await fc.sample(worldArb, 1)[0];
    await expect(buildDataExport(w.requesterId, w.role)).resolves.toBeDefined();
  });
});
