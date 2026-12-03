import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { findByText, textOf } from "@/test/element-tree";
import type { ReactNode } from "react";

// The repo has no DOM environment, so the component is called as a plain
// function with useState/useEffect stubbed (state kept per slot so re-renders
// see what handlers set), and handlers are read off the returned element tree.
// useDashboardAction is stubbed out; server actions are mocked. All data is fake.

const getProvisioningState = vi.fn();
const refresh = vi.fn();
const router = { refresh };

const slots: unknown[] = [];
let slotIndex = 0;
interface EffectRecord {
  cb: () => void | (() => void);
  deps: readonly unknown[];
  cleanup?: void | (() => void);
}
let pendingEffect: EffectRecord | null = null;
let activeEffect: EffectRecord | null = null;

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (init: unknown) => {
    const index = slotIndex++;
    return [
      index in slots ? slots[index] : init,
      (value: unknown) => {
        slots[index] = typeof value === "function" ? (value as (p: unknown) => unknown)(slots[index]) : value;
      },
    ];
  },
  useEffect: (cb: EffectRecord["cb"], deps: readonly unknown[]) => {
    const changed =
      !activeEffect ||
      activeEffect.deps.length !== deps.length ||
      activeEffect.deps.some((dep, i) => !Object.is(dep, deps[i]));
    if (changed) pendingEffect = { cb, deps };
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("../actions", () => ({
  getProtectionNumber: vi.fn(),
  getProvisioningState: (...args: unknown[]) => getProvisioningState(...args),
  releaseNumber: vi.fn(),
  sendTestAlert: vi.fn(),
  sendTestCall: vi.fn(),
}));
vi.mock("./use-dashboard-action", () => ({
  useDashboardAction: () => ({
    run: vi.fn(),
    isPending: false,
    failure: null,
    clearFailure: vi.fn(),
  }),
}));

import {
  ProtectionNumberControls,
  type ProtectionNumberControlsProps,
} from "./protection-number-controls";

const NUMBER = "+15550123456";
const base: ProtectionNumberControlsProps = {
  seniorId: "senior-1",
  provisioningState: "active",
  protectionNumber: NUMBER,
  hasPersonalNumber: true,
  maskedEscalationTarget: "(555) ••• 0000",
};

const render = (props: Partial<ProtectionNumberControlsProps> = {}): ReactNode => {
  slotIndex = 0;
  const tree = ProtectionNumberControls({ ...base, ...props });
  if (pendingEffect) {
    const next = pendingEffect;
    pendingEffect = null;
    if (typeof activeEffect?.cleanup === "function") activeEffect.cleanup();
    next.cleanup = next.cb();
    activeEffect = next;
  }
  return tree;
};

const unmount = () => {
  if (typeof activeEffect?.cleanup === "function") activeEffect.cleanup();
  activeEffect = null;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  slots.length = 0;
  pendingEffect = null;
  activeEffect = null;
});

afterEach(() => {
  unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ProtectionNumberControls active state", () => {
  it("shows the number masked, then full, then masked again", () => {
    const masked = textOf(render());
    expect(masked).not.toContain(NUMBER);
    expect(masked).toContain("0123456".slice(-4)); // last 4 digits stay visible

    const toggle = findByText(render(), Button, "Show full number");
    expect(toggle.props["aria-pressed"]).toBe(false);
    (toggle.props.onClick as () => void)();

    const shown = render();
    expect(textOf(shown)).toContain(NUMBER);
    const hide = findByText(shown, Button, "Hide full number");
    expect(hide.props["aria-pressed"]).toBe(true);
    (hide.props.onClick as () => void)();

    expect(textOf(render())).not.toContain(NUMBER);
  });

  it("copies the full stored number while it is masked", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const copy = findByText(render(), Button, "Copy");
    await (copy.props.onClick as () => Promise<void>)();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(NUMBER);
    expect(findByText(render(), Button, "Copied")).toBeDefined();
  });

  it("labels the number Public number and shows the share guidance", () => {
    const text = textOf(render());
    expect(text).toContain("Public number");
    expect(text).not.toContain("Protection number");
    expect(text).toContain(
      "Give this number to family, friends and businesses, and use it on forms and accounts instead of the senior's personal number.",
    );
    expect(text).toContain("Calls are screened, then connected to the personal number.");
  });

  it("tells the caregiver to turn off forwarding to this number", () => {
    const text = textOf(render());
    expect(text).toContain("If the personal number still forwards calls to this number, turn that forwarding off.");
    expect(text).toContain("Otherwise a connected call is sent straight back here.");
    expect(text.toLowerCase()).not.toContain("turn on call forwarding");
  });
});

describe("ProtectionNumberControls not active", () => {
  it("shows the failed message and a Try again button", () => {
    const tree = render({ provisioningState: "failed", protectionNumber: null });
    expect(textOf(tree)).toContain("We could not get a protection number. Please try again.");
    const retry = findByText(tree, Button, "Try again");
    expect(retry.props.disabled).toBe(false);
  });

  it("shows no number and a disabled button while provisioning", () => {
    const tree = render({ provisioningState: "provisioning", protectionNumber: NUMBER });
    expect(textOf(tree)).not.toContain(NUMBER);
    expect(textOf(tree)).toContain("Setting up this senior");
    expect(findByText(tree, Button, "Provisioning").props.disabled).toBe(true);
  });
});

describe("ProtectionNumberControls polling", () => {
  it("polls every 3 seconds while provisioning and keeps going while still provisioning", async () => {
    getProvisioningState.mockResolvedValue({ ok: true, provisioningState: "provisioning" });
    render({ provisioningState: "provisioning", protectionNumber: null });

    await vi.advanceTimersByTimeAsync(2999);
    expect(getProvisioningState).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(getProvisioningState).toHaveBeenCalledTimes(1);
    expect(getProvisioningState).toHaveBeenCalledWith({ seniorId: "senior-1" });
    await vi.advanceTimersByTimeAsync(3000);
    expect(getProvisioningState).toHaveBeenCalledTimes(2);
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each(["active", "failed"])("refreshes and stops polling once the state is %s", async (state) => {
    getProvisioningState.mockResolvedValue({ ok: true, provisioningState: state });
    render({ provisioningState: "provisioning", protectionNumber: null });

    await vi.advanceTimersByTimeAsync(3000);
    expect(refresh).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(12000);
    expect(getProvisioningState).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each(["active", "failed", "none"])("does not poll when the state is %s", async (state) => {
    render({ provisioningState: state, protectionNumber: state === "active" ? NUMBER : null });
    await vi.advanceTimersByTimeAsync(12000);
    expect(getProvisioningState).not.toHaveBeenCalled();
  });

  it("stops polling on unmount", async () => {
    getProvisioningState.mockResolvedValue({ ok: true, provisioningState: "provisioning" });
    render({ provisioningState: "provisioning", protectionNumber: null });
    await vi.advanceTimersByTimeAsync(3000);
    expect(getProvisioningState).toHaveBeenCalledTimes(1);

    unmount();
    await vi.advanceTimersByTimeAsync(12000);
    expect(getProvisioningState).toHaveBeenCalledTimes(1);
  });

  it("stops polling when the prop changes away from provisioning", async () => {
    getProvisioningState.mockResolvedValue({ ok: true, provisioningState: "provisioning" });
    render({ provisioningState: "provisioning", protectionNumber: null });
    render({ provisioningState: "active" });

    await vi.advanceTimersByTimeAsync(12000);
    expect(getProvisioningState).not.toHaveBeenCalled();
  });
});
