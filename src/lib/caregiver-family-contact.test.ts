import { beforeEach, describe, expect, it } from "vitest";
import {
  deriveFirstName,
  syncCaregiverFamilyContact,
  type CaregiverFamilyContactClient,
} from "./caregiver-family-contact";

/** In-memory fake of the four models the helper touches. Fake names/numbers only. */
interface Contact {
  id: string;
  seniorId: string;
  e164Number: string;
  displayName: string | null;
  isFamily: boolean;
  isPrimary: boolean;
}

let contacts: Contact[] = [];
let numbers: { caregiverId: string; e164Number: string; isPrimary: boolean }[] = [];
let caregiverName = "Dana Example";
let nextId = 1;

const keyOf = (w: { seniorId_e164Number: { seniorId: string; e164Number: string } }) =>
  w.seniorId_e164Number;

const fakeTx = {
  caregiverContactNumber: {
    findFirst: async ({ where }: { where: { caregiverId: string; isPrimary: boolean } }) =>
      numbers.find((n) => n.caregiverId === where.caregiverId && n.isPrimary === where.isPrimary) ??
      null,
  },
  caregiverProfile: {
    findUnique: async () => ({ user: { name: caregiverName } }),
  },
  knownContact: {
    findUnique: async ({ where }: { where: Parameters<typeof keyOf>[0] }) => {
      const k = keyOf(where);
      return contacts.find((c) => c.seniorId === k.seniorId && c.e164Number === k.e164Number) ?? null;
    },
    findFirst: async ({ where }: { where: { seniorId: string; isFamily: boolean; isPrimary: boolean } }) =>
      contacts.find(
        (c) =>
          c.seniorId === where.seniorId &&
          c.isFamily === where.isFamily &&
          c.isPrimary === where.isPrimary,
      ) ?? null,
    update: async ({ where, data }: { where: { id: string }; data: Partial<Contact> }) => {
      const row = contacts.find((c) => c.id === where.id);
      if (!row) throw new Error("not found");
      Object.assign(row, data);
      return row;
    },
    upsert: async ({
      where,
      create,
      update,
    }: {
      where: Parameters<typeof keyOf>[0];
      create: Omit<Contact, "id">;
      update: Partial<Contact>;
    }) => {
      const k = keyOf(where);
      const row = contacts.find((c) => c.seniorId === k.seniorId && c.e164Number === k.e164Number);
      if (row) return Object.assign(row, update);
      const made = { id: `kc-${nextId++}`, ...create };
      contacts.push(made);
      return made;
    },
  },
} as unknown as CaregiverFamilyContactClient;

const CAREGIVER = "cg-1";
const SENIOR = "sen-1";
const CG_NUMBER = "+15550001001";

beforeEach(() => {
  contacts = [];
  numbers = [{ caregiverId: CAREGIVER, e164Number: CG_NUMBER, isPrimary: true }];
  caregiverName = "Dana Example";
  nextId = 1;
});

describe("syncCaregiverFamilyContact", () => {
  it("creates a primary family contact named after the caregiver when none exists", async () => {
    const result = await syncCaregiverFamilyContact(fakeTx, { caregiverId: CAREGIVER, seniorId: SENIOR });

    expect(result).toEqual({ action: "created" });
    expect(contacts).toEqual([
      expect.objectContaining({
        seniorId: SENIOR,
        e164Number: CG_NUMBER,
        displayName: "Dana",
        isFamily: true,
        isPrimary: true,
      }),
    ]);
  });

  it("does not displace an existing primary family contact", async () => {
    contacts.push({
      id: "kc-0",
      seniorId: SENIOR,
      e164Number: "+15550002002",
      displayName: "Maria",
      isFamily: true,
      isPrimary: true,
    });

    await syncCaregiverFamilyContact(fakeTx, { caregiverId: CAREGIVER, seniorId: SENIOR });

    const added = contacts.find((c) => c.e164Number === CG_NUMBER);
    expect(added).toMatchObject({ isFamily: true, isPrimary: false });
    expect(contacts.find((c) => c.id === "kc-0")).toMatchObject({ isPrimary: true, displayName: "Maria" });
  });

  it("makes an existing contact with the same number family without changing its name or primary flag", async () => {
    contacts.push({
      id: "kc-0",
      seniorId: SENIOR,
      e164Number: CG_NUMBER,
      displayName: "Daughter",
      isFamily: false,
      isPrimary: false,
    });

    const result = await syncCaregiverFamilyContact(fakeTx, { caregiverId: CAREGIVER, seniorId: SENIOR });

    expect(result).toEqual({ action: "updated" });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({ displayName: "Daughter", isFamily: true, isPrimary: false });
  });

  it("keeps an existing primary flag when the matching contact is already primary", async () => {
    contacts.push({
      id: "kc-0",
      seniorId: SENIOR,
      e164Number: CG_NUMBER,
      displayName: null,
      isFamily: true,
      isPrimary: true,
    });

    await syncCaregiverFamilyContact(fakeTx, { caregiverId: CAREGIVER, seniorId: SENIOR });

    expect(contacts[0]).toMatchObject({ displayName: null, isFamily: true, isPrimary: true });
  });

  it("does nothing when the caregiver has no primary number", async () => {
    numbers = [{ caregiverId: CAREGIVER, e164Number: CG_NUMBER, isPrimary: false }];

    const result = await syncCaregiverFamilyContact(fakeTx, { caregiverId: CAREGIVER, seniorId: SENIOR });

    expect(result).toEqual({ action: "skipped" });
    expect(contacts).toHaveLength(0);
  });

  it("is idempotent", async () => {
    await syncCaregiverFamilyContact(fakeTx, { caregiverId: CAREGIVER, seniorId: SENIOR });
    const second = await syncCaregiverFamilyContact(fakeTx, { caregiverId: CAREGIVER, seniorId: SENIOR });

    expect(second).toEqual({ action: "updated" });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({ displayName: "Dana", isPrimary: true });
  });

  it("falls back to 'Family' for an empty caregiver name", async () => {
    caregiverName = "   ";

    await syncCaregiverFamilyContact(fakeTx, { caregiverId: CAREGIVER, seniorId: SENIOR });

    expect(contacts[0].displayName).toBe("Family");
  });
});

describe("deriveFirstName", () => {
  it("takes the first word, ignoring extra whitespace", () => {
    expect(deriveFirstName("  Dana   Q.   Example ")).toBe("Dana");
    expect(deriveFirstName("Dana\tExample")).toBe("Dana");
  });

  it("truncates to 100 characters", () => {
    expect(deriveFirstName("x".repeat(150))).toBe("x".repeat(100));
  });

  it("falls back to 'Family' for empty, blank or missing names", () => {
    expect(deriveFirstName("")).toBe("Family");
    expect(deriveFirstName("  \n ")).toBe("Family");
    expect(deriveFirstName(null)).toBe("Family");
    expect(deriveFirstName(undefined)).toBe("Family");
  });
});
