import { describe, it, expect, vi, beforeEach } from "vitest";

const afterMock = vi.fn();
const provisionMock = vi.fn();

vi.mock("next/server", () => ({ after: (cb: () => unknown) => afterMock(cb) }));
vi.mock("@/app/actions/provisioning", () => ({
  provisionProtectionNumber: (...args: unknown[]) => provisionMock(...args),
}));

import { scheduleAutomaticProvisioning } from "./schedule-provisioning";

describe("scheduleAutomaticProvisioning", () => {
  beforeEach(() => {
    afterMock.mockReset();
    provisionMock.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("defers provisioning to after() without running it inline", () => {
    scheduleAutomaticProvisioning({ caregiverUserId: "u1", seniorId: "s1" });
    expect(afterMock).toHaveBeenCalledTimes(1);
    expect(provisionMock).not.toHaveBeenCalled();
  });

  it("calls provisionProtectionNumber when the callback runs", async () => {
    provisionMock.mockResolvedValue({ ok: true });
    scheduleAutomaticProvisioning({ caregiverUserId: "u1", seniorId: "s1" });
    await afterMock.mock.calls[0][0]();
    expect(provisionMock).toHaveBeenCalledWith({ caregiverUserId: "u1", seniorId: "s1" });
  });

  it("swallows an exception thrown by provisioning", async () => {
    provisionMock.mockRejectedValue(new Error("boom"));
    scheduleAutomaticProvisioning({ caregiverUserId: "u1", seniorId: "s1" });
    await expect(afterMock.mock.calls[0][0]()).resolves.toBeUndefined();
  });
});
