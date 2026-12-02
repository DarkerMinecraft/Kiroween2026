import { beforeEach, describe, expect, it, vi } from "vitest";

// Unit tests for saveSeniorPreferences.
// Validates: Requirements 13.1, 7.2

const seniorFindUnique = vi.fn();
const preferencesUpsert = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    seniorProfile: { findUnique: (...a: unknown[]) => seniorFindUnique(...a) },
    seniorPreferences: { upsert: (...a: unknown[]) => preferencesUpsert(...a) },
  },
}));

const { saveSeniorPreferences } = await import("./senior-preferences");

beforeEach(() => {
  vi.clearAllMocks();
  seniorFindUnique.mockResolvedValue({ id: "senior-1" });
  preferencesUpsert.mockImplementation(async ({ update }: { update: object }) => ({
    textSize: "large",
    contrastMode: "standard",
    displayName: null,
    showKnownContacts: true,
    showRecentCalls: true,
    ...update,
  }));
});

describe("saveSeniorPreferences", () => {
  it("upserts only the supplied fields for the signed-in senior", async () => {
    const result = await saveSeniorPreferences({
      seniorUserId: "user-1",
      contrastMode: "high",
      displayName: "  Rose ",
    });

    expect(result).toMatchObject({
      ok: true,
      preferences: { contrastMode: "high", displayName: "Rose" },
    });
    expect(preferencesUpsert.mock.calls[0][0].where).toEqual({ seniorId: "senior-1" });
    expect(preferencesUpsert.mock.calls[0][0].update).toEqual({
      contrastMode: "high",
      displayName: "Rose",
    });
  });

  it("rejects an invalid text size without writing", async () => {
    const result = await saveSeniorPreferences({
      seniorUserId: "user-1",
      textSize: "huge" as never,
    });

    expect(result).toMatchObject({ ok: false, code: "invalid_value", field: "textSize" });
    expect(preferencesUpsert).not.toHaveBeenCalled();
  });

  it("returns unauthorized when the user has no senior profile", async () => {
    seniorFindUnique.mockResolvedValue(null);

    const result = await saveSeniorPreferences({ seniorUserId: "user-9", textSize: "large" });

    expect(result).toMatchObject({ ok: false, code: "unauthorized" });
    expect(preferencesUpsert).not.toHaveBeenCalled();
  });
});
