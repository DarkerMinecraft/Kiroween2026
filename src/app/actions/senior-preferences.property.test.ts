import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  profiles: new Map<string, string>(), // userId -> profileId
  prefs: new Map<string, Record<string, unknown>>(), // profileId -> row
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    seniorProfile: {
      findUnique: async ({ where }: { where: { userId: string } }) => {
        const id = store.profiles.get(where.userId);
        return id ? { id } : null;
      },
    },
    seniorPreferences: {
      findUnique: async ({ where }: { where: { seniorId: string } }) =>
        store.prefs.get(where.seniorId) ?? null,
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { seniorId: string };
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      }) => {
        const existing = store.prefs.get(where.seniorId);
        const row = existing
          ? { ...existing, ...update }
          : {
              textSize: "large",
              contrastMode: "standard",
              displayName: null,
              showKnownContacts: true,
              showRecentCalls: true,
              ...create,
            };
        store.prefs.set(where.seniorId, row);
        return row;
      },
    },
  },
}));

import {
  saveSeniorPreferences,
  type SavePreferencesInput,
} from "./senior-preferences";

const RUNS = { numRuns: 100 };
const TEXT_SIZES = ["normal", "large", "extra_large"] as const;
const CONTRAST_MODES = ["standard", "high"] as const;

const badTextSize = fc
  .string()
  .filter((s) => !(TEXT_SIZES as readonly string[]).includes(s));
const badContrast = fc
  .string()
  .filter((s) => !(CONTRAST_MODES as readonly string[]).includes(s));
const longName = fc
  .string({ minLength: 51, maxLength: 120 })
  .filter((s) => s.trim().length > 50);
const okName = fc
  .string({ minLength: 1, maxLength: 50 })
  .filter((s) => s.trim() === s && s.length > 0);

const baseline = fc.record({
  textSize: fc.constantFrom(...TEXT_SIZES),
  contrastMode: fc.constantFrom(...CONTRAST_MODES),
  displayName: fc.option(okName, { nil: null }),
  showKnownContacts: fc.boolean(),
  showRecentCalls: fc.boolean(),
});

beforeEach(() => {
  store.profiles.clear();
  store.prefs.clear();
  store.profiles.set("user-a", "prof-a");
  store.profiles.set("user-b", "prof-b");
});

describe("Feature: caregiver-dashboard-management, Property 16: An out-of-range Senior_Preferences value is always rejected and the stored value is unchanged", () => {
  // **Validates: Requirements 10.4, 10.10**
  it("rejects out-of-range values and leaves the stored row unchanged", async () => {
    await fc.assert(
      fc.asyncProperty(
        baseline,
        fc.oneof(
          badTextSize.map((v) => ({ textSize: v, field: "textSize" })),
          badContrast.map((v) => ({ contrastMode: v, field: "contrastMode" })),
          longName.map((v) => ({ displayName: v, field: "displayName" })),
        ),
        async (initial, bad) => {
          store.prefs.clear();
          store.prefs.set("prof-a", { ...initial });
          const before = JSON.stringify(store.prefs.get("prof-a"));
          const { field, ...patch } = bad;

          const result = await saveSeniorPreferences({
            seniorUserId: "user-a",
            ...(patch as Partial<SavePreferencesInput>),
          });

          expect(result.ok).toBe(false);
          if (!result.ok) {
            expect(result.code).toBe("invalid_value");
            expect(result.field).toBe(field);
          }
          expect(JSON.stringify(store.prefs.get("prof-a"))).toBe(before);
        },
      ),
      RUNS,
    );
  });

  // **Validates: Requirements 10.9, 10.10**
  it("accepts in-range values and stores exactly what was submitted", async () => {
    await fc.assert(
      fc.asyncProperty(baseline, baseline, async (initial, next) => {
        store.prefs.clear();
        store.prefs.set("prof-a", { ...initial });

        const result = await saveSeniorPreferences({
          seniorUserId: "user-a",
          ...next,
          displayName: next.displayName ?? "",
        });

        expect(result.ok).toBe(true);
        expect(store.prefs.get("prof-a")).toEqual(next);
      }),
      RUNS,
    );
  });
});

describe("Feature: caregiver-dashboard-management, Property 17: Saving one Senior's preferences never changes another Senior's stored preferences", () => {
  // **Validates: Requirements 10.4, 10.9, 10.10**
  it("leaves the other Senior's row (or absence) unchanged", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.option(baseline, { nil: undefined }),
        baseline,
        async (otherInitial, payload) => {
          store.prefs.clear();
          if (otherInitial) store.prefs.set("prof-b", { ...otherInitial });
          const before = JSON.stringify(store.prefs.get("prof-b") ?? null);

          const result = await saveSeniorPreferences({
            seniorUserId: "user-a",
            ...payload,
            displayName: payload.displayName ?? "",
          });

          expect(result.ok).toBe(true);
          expect(JSON.stringify(store.prefs.get("prof-b") ?? null)).toBe(before);
          expect(store.prefs.has("prof-a")).toBe(true);
        },
      ),
      RUNS,
    );
  });
});
