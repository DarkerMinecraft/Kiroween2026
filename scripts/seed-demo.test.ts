import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Unit tests for the demo seed (task 5.6). `@/lib/prisma` is replaced by an
 * in-memory store keyed on each model's unique key, so a duplicate would show
 * up as a larger store. `@/lib/signalwire` is mocked; nothing touches the real
 * database or SignalWire.
 */

const { stores, prismaMock, findNumberIdByE164, configureInboundHandler } = vi.hoisted(() => {
  const stores: Record<string, Map<string, Record<string, unknown>>> = {};
  const model = (name: string, keyOf: (args: { where: Record<string, unknown> }) => string) => {
    stores[name] = new Map();
    return {
      upsert: async (args: {
        where: Record<string, unknown>;
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      }) => {
        const key = keyOf(args);
        const existing = stores[name].get(key);
        const row = existing
          ? { ...existing, ...args.update }
          : { id: `${name}-${stores[name].size + 1}`, ...args.create };
        stores[name].set(key, row);
        return row;
      },
    };
  };
  const compound = (args: { where: Record<string, unknown> }) =>
    JSON.stringify(Object.values(args.where)[0]);
  const user = model("user", (a) => String(a.where.email));
  const seniorProfile = model("seniorProfile", (a) => String(a.where.userId));
  const prismaMock = {
    user: { ...user, findFirst: vi.fn(async () => null) },
    seniorProfile: {
      ...seniorProfile,
      findUnique: vi.fn(async () => ({ id: "seniorProfile-1", consent: { withdrawn: false } })),
      update: vi.fn(async () => ({})),
    },
    consentRecord: model("consentRecord", (a) => String(a.where.seniorId)),
    knownContact: model("knownContact", compound),
    blockedNumber: model("blockedNumber", compound),
    protectionNumber: model("protectionNumber", (a) => String(a.where.seniorId)),
    subscription: model("subscription", (a) => String(a.where.seniorId)),
    careLink: model("careLink", compound),
    $disconnect: vi.fn(),
  };
  return {
    stores,
    prismaMock,
    findNumberIdByE164: vi.fn(),
    configureInboundHandler: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/signalwire", () => ({ findNumberIdByE164, configureInboundHandler }));

import { seedDemo } from "./seed-demo";

const PHONES = {
  SPIKE_OPERATOR_NUMBER: "+15550001111",
  SPIKE_SENIOR_PHONE: "+15550002222",
  SPIKE_SAVED_PHONE: "+15550003333",
  SPIKE_BLOCKED_PHONE: "+15550004444",
  SPIKE_MARIA_PHONE: "+15550005555",
};
const SECRET = "super-secret-webhook-token-xyz";
const API_TOKEN = "PT-api-token-should-never-print";

let logged: string;

beforeEach(() => {
  for (const store of Object.values(stores)) store.clear();
  vi.clearAllMocks();
  for (const [key, value] of Object.entries(PHONES)) vi.stubEnv(key, value);
  vi.stubEnv("TRIAL_FORWARDING", "true");
  vi.stubEnv("DEMO_CAREGIVER_EMAIL", "");
  vi.stubEnv("APP_BASE_URL", "https://demo.ngrok.test");
  vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("SIGNALWIRE_API_TOKEN", API_TOKEN);
  findNumberIdByE164.mockResolvedValue("number-id-1");
  configureInboundHandler.mockResolvedValue(undefined);
  logged = "";
  const capture = (...args: unknown[]) => {
    logged += `${args.map(String).join(" ")}\n`;
  };
  vi.spyOn(console, "log").mockImplementation(capture);
  vi.spyOn(console, "warn").mockImplementation(capture);
  vi.spyOn(console, "error").mockImplementation(capture);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const sizes = () => Object.fromEntries(Object.entries(stores).map(([k, v]) => [k, v.size]));

describe("seedDemo", () => {
  it("creates the demo Senior, consent, contacts, block, number and trial subscription", async () => {
    await seedDemo();

    expect(sizes()).toMatchObject({
      user: 1,
      seniorProfile: 1,
      consentRecord: 1,
      knownContact: 2,
      blockedNumber: 1,
      protectionNumber: 1,
      subscription: 1,
    });
    const contacts = [...stores.knownContact.values()];
    expect(contacts.find((c) => c.e164Number === PHONES.SPIKE_MARIA_PHONE)).toMatchObject({
      isFamily: true,
      isPrimary: true,
    });
    expect(contacts.some((c) => c.e164Number === PHONES.SPIKE_SAVED_PHONE)).toBe(true);
    expect([...stores.blockedNumber.values()][0].e164Number).toBe(PHONES.SPIKE_BLOCKED_PHONE);
    expect([...stores.protectionNumber.values()][0]).toMatchObject({
      e164Number: PHONES.SPIKE_OPERATOR_NUMBER,
      personalNumber: PHONES.SPIKE_SENIOR_PHONE,
      signalwireId: "number-id-1",
    });
    expect([...stores.subscription.values()][0]).toMatchObject({ state: "trial" });
    expect(prismaMock.seniorProfile.update).toHaveBeenCalledWith({
      where: { id: "seniorProfile-1" },
      data: { forwardingActive: true },
    });
  });

  it("points the number at the inbound URL as (numberId, non-empty name, url)", async () => {
    await seedDemo();

    expect(configureInboundHandler).toHaveBeenCalledTimes(1);
    const [numberId, name, url] = configureInboundHandler.mock.calls[0];
    expect(numberId).toBe("number-id-1");
    expect(typeof name).toBe("string");
    expect(name.trim().length).toBeGreaterThan(0);
    expect(url).toBe(
      `https://demo.ngrok.test/api/telephony/inbound?token=${encodeURIComponent(SECRET)}`,
    );
  });

  it.each([undefined, "", "TRUE", "false", "1"])(
    "refuses when TRIAL_FORWARDING is %j and writes nothing",
    async (value) => {
      if (value === undefined) vi.stubEnv("TRIAL_FORWARDING", undefined as unknown as string);
      else vi.stubEnv("TRIAL_FORWARDING", value);

      await expect(seedDemo()).rejects.toThrow(/TRIAL_FORWARDING/);
      expect(Object.values(sizes()).every((n) => n === 0)).toBe(true);
      expect(findNumberIdByE164).not.toHaveBeenCalled();
      expect(configureInboundHandler).not.toHaveBeenCalled();
    },
  );

  it.each(Object.keys(PHONES))("names %s in the error when it is missing", async (name) => {
    vi.stubEnv(name, "");

    await expect(seedDemo()).rejects.toThrow(new RegExp(`Missing.*${name}`));
    expect(Object.values(sizes()).every((n) => n === 0)).toBe(true);
    expect(configureInboundHandler).not.toHaveBeenCalled();
  });

  it("creates no duplicates on a second run and re-points the number", async () => {
    await seedDemo();
    const first = sizes();
    await seedDemo();

    expect(sizes()).toEqual(first);
    expect(configureInboundHandler).toHaveBeenCalledTimes(2);
  });

  it("links the Caregiver when DEMO_CAREGIVER_EMAIL matches an account", async () => {
    vi.stubEnv("DEMO_CAREGIVER_EMAIL", "care@example.com");
    prismaMock.user.findFirst.mockResolvedValueOnce({ caregiverProfile: { id: "cg-1" } } as never);

    await seedDemo();

    expect(stores.careLink.size).toBe(1);
  });

  it("does not log secrets or unmasked phone numbers", async () => {
    await seedDemo();

    expect(logged.length).toBeGreaterThan(0);
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain(API_TOKEN);
    expect(logged).not.toContain("token=");
    for (const phone of Object.values(PHONES)) expect(logged).not.toContain(phone);
    expect(logged).toContain("***2222");
  });
});
