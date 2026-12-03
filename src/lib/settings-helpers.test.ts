import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Feature: user-settings-privacy-subscription. All values are fake.
// Validates: Requirements 1.2, 1.3, 13.4

const { getActualRole, auditCreate } = vi.hoisted(() => ({
  getActualRole: vi.fn(),
  auditCreate: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new Error(`redirect:${target}`);
  },
}));
vi.mock("@/lib/session-role", () => ({ getActualRole }));
vi.mock("@/lib/prisma", () => ({
  prisma: { auditEvent: { create: auditCreate } },
}));

import { recordAuditEvent } from "./audit";
import { requireAnyRole } from "./require-role";
import { regateSeniorForwarding, type ForwardingRegateClient } from "./screening";

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());

describe("requireAnyRole", () => {
  it("redirects signed-out users to login returning to /settings", async () => {
    getActualRole.mockResolvedValue({ status: "signed_out" });
    await expect(requireAnyRole()).rejects.toThrow("redirect:/login?from=/settings");
  });

  it("redirects users without a role to /post-auth", async () => {
    getActualRole.mockResolvedValue({ status: "no_role", userId: "u1" });
    await expect(requireAnyRole()).rejects.toThrow("redirect:/post-auth");
  });

  it.each(["senior", "caregiver", "partner"] as const)(
    "returns the user id and role for %s",
    async (role) => {
      getActualRole.mockResolvedValue({ status: "ok", userId: "u1", role });
      await expect(requireAnyRole()).resolves.toEqual({ userId: "u1", role });
    },
  );
});

describe("recordAuditEvent", () => {
  it("writes only the user id and action", async () => {
    await recordAuditEvent("u1", "data_export");
    expect(auditCreate).toHaveBeenCalledTimes(1);
    expect(auditCreate).toHaveBeenCalledWith({
      data: { userId: "u1", action: "data_export" },
    });
  });

  it("uses a supplied transaction client instead of the shared one", async () => {
    const txCreate = vi.fn();
    await recordAuditEvent("u1", "consent_withdrawn", {
      auditEvent: { create: txCreate },
    } as never);
    expect(txCreate).toHaveBeenCalledWith({
      data: { userId: "u1", action: "consent_withdrawn" },
    });
    expect(auditCreate).not.toHaveBeenCalled();
  });
});

describe("regateSeniorForwarding", () => {
  const makeClient = (
    senior: { consent: { withdrawn: boolean } | null; subscription: { state: string } | null } | null,
  ) => {
    const update = vi.fn().mockResolvedValue({});
    const client: ForwardingRegateClient = {
      seniorProfile: { findUnique: vi.fn().mockResolvedValue(senior), update },
    };
    return { client, update };
  };

  it.each([
    [{ withdrawn: false }, { state: "active" }, true],
    [{ withdrawn: true }, { state: "active" }, false],
    [null, { state: "active" }, false],
    [{ withdrawn: false }, null, false],
    [{ withdrawn: false }, { state: "past_due" }, false],
    [{ withdrawn: false }, { state: "canceled" }, false],
  ])("consent=%j subscription=%j -> %s", async (consent, subscription, expected) => {
    const { client, update } = makeClient({ consent, subscription });
    expect(await regateSeniorForwarding("s1", client)).toBe(expected);
    expect(update).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { forwardingActive: expected },
    });
  });

  it("passes the trial state only while TRIAL_FORWARDING is exactly true", async () => {
    const senior = { consent: { withdrawn: false }, subscription: { state: "trial" } };
    vi.stubEnv("TRIAL_FORWARDING", "true");
    expect(await regateSeniorForwarding("s1", makeClient(senior).client)).toBe(true);
    vi.stubEnv("TRIAL_FORWARDING", "false");
    expect(await regateSeniorForwarding("s1", makeClient(senior).client)).toBe(false);
  });

  it("returns false without writing when the senior does not exist", async () => {
    const { client, update } = makeClient(null);
    expect(await regateSeniorForwarding("missing", client)).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
});
