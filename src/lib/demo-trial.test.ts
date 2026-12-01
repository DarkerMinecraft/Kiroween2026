import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    seniorProfile: { findUnique: vi.fn(), update: vi.fn() },
    subscription: { upsert: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { setSeniorTrial } from "@/lib/demo-trial";

describe("setSeniorTrial", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const expectNoPrismaCalls = () => {
    expect(prismaMock.seniorProfile.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.seniorProfile.update).not.toHaveBeenCalled();
    expect(prismaMock.subscription.upsert).not.toHaveBeenCalled();
  };

  it("refuses and writes nothing when TRIAL_FORWARDING is unset", async () => {
    vi.stubEnv("TRIAL_FORWARDING", undefined as unknown as string);
    delete process.env.TRIAL_FORWARDING;
    await expect(setSeniorTrial("s1")).rejects.toThrow(/TRIAL_FORWARDING/);
    expectNoPrismaCalls();
  });

  it.each(["false", "TRUE", "1"])(
    'refuses and writes nothing when TRIAL_FORWARDING is "%s"',
    async (value) => {
      vi.stubEnv("TRIAL_FORWARDING", value);
      await expect(setSeniorTrial("s1")).rejects.toThrow(/TRIAL_FORWARDING/);
      expectNoPrismaCalls();
    },
  );

  it("sets trial state and activates forwarding when enabled with valid consent", async () => {
    vi.stubEnv("TRIAL_FORWARDING", "true");
    prismaMock.seniorProfile.findUnique.mockResolvedValue({
      id: "s1",
      consent: { withdrawn: false },
    });
    prismaMock.subscription.upsert.mockResolvedValue({});
    prismaMock.seniorProfile.update.mockResolvedValue({});

    const result = await setSeniorTrial("s1");

    expect(result).toEqual({ forwardingActive: true });
    expect(prismaMock.subscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { seniorId: "s1" },
        update: { state: "trial" },
        create: expect.objectContaining({ seniorId: "s1", state: "trial" }),
      }),
    );
    expect(prismaMock.seniorProfile.update).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { forwardingActive: true },
    });
  });

  it("leaves forwarding inactive when consent is missing", async () => {
    vi.stubEnv("TRIAL_FORWARDING", "true");
    prismaMock.seniorProfile.findUnique.mockResolvedValue({
      id: "s1",
      consent: null,
    });

    const result = await setSeniorTrial("s1");

    expect(result).toEqual({ forwardingActive: false });
    expect(prismaMock.seniorProfile.update).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { forwardingActive: false },
    });
  });
});
