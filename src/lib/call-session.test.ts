import { beforeEach, describe, expect, it, vi } from "vitest";

const { updateMany } = vi.hoisted(() => ({ updateMany: vi.fn() }));

vi.mock("@/lib/prisma", () => ({ prisma: { callSession: { updateMany } } }));

import {
  claimAlertCallSlot,
  claimOutcome,
  claimReplyCooldown,
  claimWarnSeniorCooldown,
  markWhisperBusyUntil,
  releaseAlertCallSlot,
  resolveHangupOutcome,
  rollbackWarnSeniorCooldown,
} from "@/lib/call-session";
import { isWithinCooldown } from "@/lib/cooldown";

const state = (seniorJoined: boolean, seniorLegAnswered: boolean) => ({
  seniorJoined,
  seniorLegAnswered,
  endedAt: null,
});

describe("isWithinCooldown", () => {
  const now = new Date(100_000);
  it("is false with no previous play", () => {
    expect(isWithinCooldown(now, null, 10_000)).toBe(false);
  });
  it("is true inside the window and false at its boundary", () => {
    expect(isWithinCooldown(now, new Date(95_000), 10_000)).toBe(true);
    expect(isWithinCooldown(now, new Date(90_000), 10_000)).toBe(false);
  });
});

describe("resolveHangupOutcome", () => {
  it("caller hangs up while Senior ringing: end Senior, no whisper", () => {
    expect(resolveHangupOutcome(state(false, false), { type: "caller_leg_ended" })).toEqual({
      outcome: "caller_hung_up",
      whisperToSenior: null,
      endSeniorLeg: true,
      endFamilyLegs: false,
      endCallerLeg: false,
    });
  });
  it("caller hangs up after Senior answered but before join: whisper then end", () => {
    const r = resolveHangupOutcome(state(false, true), { type: "conference_empty_before_senior" });
    expect(r.outcome).toBe("caller_hung_up");
    expect(r.whisperToSenior).toBe("The caller hung up.");
    expect(r.endSeniorLeg).toBe(true);
  });
  it("caller hangs up after join: connected, end all legs", () => {
    expect(resolveHangupOutcome(state(true, true), { type: "caller_leg_ended" })).toEqual({
      outcome: "connected",
      whisperToSenior: "The caller hung up.",
      endSeniorLeg: true,
      endFamilyLegs: true,
      endCallerLeg: false,
    });
  });
  it("senior leg ends before join: senior_no_answer and end the Caller", () => {
    for (const type of ["senior_leg_ended", "senior_dial_timeout", "senior_dial_failed"] as const) {
      const r = resolveHangupOutcome(state(false, true), { type });
      expect(r.outcome).toBe("senior_no_answer");
      expect(r.endCallerLeg).toBe(true);
      expect(r.whisperToSenior).toBeNull();
    }
  });
  it("senior leaves after join: connected, end every other leg", () => {
    const r = resolveHangupOutcome(state(true, true), { type: "senior_leg_ended" });
    expect(r).toMatchObject({ outcome: "connected", endFamilyLegs: true, endCallerLeg: true });
  });
  it("senior_leg_answered never sets an outcome", () => {
    expect(resolveHangupOutcome(state(false, false), { type: "senior_leg_answered" })).toEqual({
      outcome: null,
      whisperToSenior: null,
      endSeniorLeg: false,
      endFamilyLegs: false,
      endCallerLeg: false,
    });
  });
});

describe("atomic claims", () => {
  beforeEach(() => updateMany.mockReset());
  const now = new Date(100_000);

  it("claimWarnSeniorCooldown scopes to the session and cooldown window", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    await expect(claimWarnSeniorCooldown("s1", now)).resolves.toBe(true);
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: "s1",
        OR: [{ lastWarnAt: null }, { lastWarnAt: { lte: new Date(90_000) } }],
      },
      data: { lastWarnAt: now },
    });
  });
  it("markWhisperBusyUntil only ever moves the busy time later", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    const busyUntil = new Date(105_000);
    await expect(markWhisperBusyUntil("s1", busyUntil)).resolves.toBe(true);
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: "s1",
        OR: [{ whisperBusyUntil: null }, { whisperBusyUntil: { lt: busyUntil } }],
      },
      data: { whisperBusyUntil: busyUntil },
    });
  });
  it("returns false when another request already holds the claim", async () => {
    updateMany.mockResolvedValue({ count: 0 });
    await expect(claimReplyCooldown("s1", now)).resolves.toBe(false);
    await expect(claimAlertCallSlot("s1")).resolves.toBe(false);
    await expect(claimOutcome("s1", "caller_hung_up")).resolves.toBe(false);
  });
  it("claimOutcome only writes when outcome is null", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    await claimOutcome("s1", "connected", now);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "s1", outcome: null },
      data: { outcome: "connected", endedAt: now },
    });
  });
  it("rollback applies only while the claimed value is current", async () => {
    updateMany.mockResolvedValue({ count: 0 });
    const prev = new Date(1);
    await expect(rollbackWarnSeniorCooldown("s1", now, prev)).resolves.toBe(false);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "s1", lastWarnAt: now },
      data: { lastWarnAt: prev },
    });
  });
  it("releaseAlertCallSlot resets alertCallPlaced", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    await expect(releaseAlertCallSlot("s1")).resolves.toBe(true);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "s1", alertCallPlaced: true },
      data: { alertCallPlaced: false },
    });
  });
});
