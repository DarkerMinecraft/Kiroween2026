import { Lamp } from "@/components/landing/primitives";
import { maskPhoneNumber } from "@/lib/dashboard/mask-phone";
import type { ProvisioningState } from "@/lib/constants";

/** Human-readable labels for each Protection_Number provisioning state (Req 9.8). */
export const PROVISIONING_LABELS: Record<ProvisioningState, string> = {
  none: "Not provisioned",
  provisioning: "Provisioning…",
  active: "Active",
  releasing: "Releasing…",
  failed: "Failed",
};

/**
 * Provisioning status plus the masked Protection_Number line. The number is
 * always masked to its last 4 digits.
 */
export const ProtectionStatus = ({
  provisioningState,
  e164Number,
}: {
  readonly provisioningState: ProvisioningState;
  readonly e164Number: string | null;
}) => (
  <div className="flex flex-wrap items-center gap-3">
    {provisioningState === "active" ? (
      <span className="inline-flex items-center gap-2 rounded-full bg-[#E5F0EA] px-3.5 py-2 text-sm font-semibold text-[#1F5A41]">
        <span aria-hidden="true" className="size-2 rounded-full bg-ok" />
        Protected
      </span>
    ) : (
      <span className="inline-flex items-center gap-2 rounded-full border border-wire px-3.5 py-2 text-sm text-body">
        <Lamp />
        {PROVISIONING_LABELS[provisioningState]}
      </span>
    )}
    <span className="font-mono text-[13px] text-body">
      Protection number
      {e164Number ? ` ${maskPhoneNumber(e164Number)}` : " none yet"}
    </span>
  </div>
);
