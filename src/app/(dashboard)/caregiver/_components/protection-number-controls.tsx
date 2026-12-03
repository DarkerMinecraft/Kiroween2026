"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  getProtectionNumber,
  getProvisioningState,
  releaseNumber,
  sendTestAlert,
  sendTestCall,
} from "@/app/(dashboard)/caregiver/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { maskPhoneNumber } from "@/lib/dashboard/mask-phone";
import { ActionError } from "./action-error";
import { ConfirmActionButton } from "./confirm-action-button";
import { useDashboardAction } from "./use-dashboard-action";

const INPUT = "h-11 rounded-xl bg-card px-3.5 text-base";
const PILL = "h-auto min-h-11 rounded-full px-5 text-sm font-semibold";
const PRIMARY = `${PILL} bg-navy text-white hover:bg-ink`;
const SECONDARY = `${PILL} border-line bg-card text-ink`;
const MONO_LABEL = "font-mono text-[11px] tracking-[0.1em] text-muted-foreground uppercase";

export interface ProtectionNumberControlsProps {
  readonly seniorId: string;
  readonly provisioningState: string;
  readonly protectionNumber: string | null;
  readonly hasPersonalNumber: boolean;
  /** Masked Escalation_Target; the test alert is offered only when one exists. */
  readonly maskedEscalationTarget: string | null;
}

/**
 * Get / copy / release the Protection_Number, plus Send test call and Send test
 * alert. The number is shown masked to its last 4 digits; Copy still copies
 * the full number so the Caregiver can share it.
 */
export const ProtectionNumberControls = ({
  seniorId,
  provisioningState,
  protectionNumber,
  hasPersonalNumber,
  maskedEscalationTarget,
}: ProtectionNumberControlsProps) => {
  const provision = useDashboardAction();
  const testCall = useDashboardAction();
  const testAlert = useDashboardAction();
  const [areaCode, setAreaCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [testNotice, setTestNotice] = useState<string | null>(null);
  const [showFull, setShowFull] = useState(false);
  const router = useRouter();

  const isProvisioning = provisioningState === "provisioning";

  // Poll only while provisioning; the cleanup stops it on state change and unmount.
  useEffect(() => {
    if (!isProvisioning) return;
    const id = setInterval(async () => {
      try {
        const result = await getProvisioningState({ seniorId });
        if (result.ok && result.provisioningState !== "provisioning") {
          clearInterval(id);
          router.refresh();
        }
      } catch {
        // Keep polling; a transient failure should not stop the status check.
      }
    }, 3000);
    return () => clearInterval(id);
  }, [isProvisioning, seniorId, router]);

  const isActive = provisioningState === "active" && protectionNumber !== null;
  const isBusy = provision.isPending || provisioningState === "provisioning";
  const hasFailed = provision.failure !== null || provisioningState === "failed";

  const copy = async () => {
    if (!protectionNumber) return;
    try {
      await navigator.clipboard.writeText(protectionNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  if (isActive) {
    return (
      <div className="space-y-4">
        <div className="space-y-2">
          <p className={MONO_LABEL}>Public number</p>
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-base">
              {showFull ? protectionNumber : maskPhoneNumber(protectionNumber)}
            </span>
            <Button
              variant="outline"
              className={SECONDARY}
              aria-pressed={showFull}
              onClick={() => setShowFull((value) => !value)}
            >
              {showFull ? "Hide full number" : "Show full number"}
            </Button>
            <Button variant="outline" className={SECONDARY} onClick={copy}>
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <p className="text-[13px] leading-normal text-muted-foreground">
            Give this number to family, friends and businesses, and use it on
            forms and accounts instead of the senior&apos;s personal number.
            Calls are screened, then connected to the personal number.
          </p>
          <p className="text-[13px] leading-normal text-muted-foreground">
            If the personal number still forwards calls to this number, turn
            that forwarding off. Otherwise a connected call is sent straight
            back here.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className={SECONDARY}
            disabled={testCall.isPending}
            onClick={() => {
              setTestNotice(null);
              testCall.run(
                () => sendTestCall({ seniorId }),
                () => setTestNotice("Test call placed."),
              );
            }}
          >
            {testCall.isPending ? "Calling…" : "Send test call"}
          </Button>
          <Button
            variant="outline"
            className={SECONDARY}
            disabled={testAlert.isPending || maskedEscalationTarget === null}
            onClick={() => {
              setTestNotice(null);
              testAlert.run(
                () => sendTestAlert({ seniorId }),
                () => setTestNotice("Test alert placed."),
              );
            }}
          >
            {testAlert.isPending ? "Calling…" : "Send test alert"}
          </Button>
          <ConfirmActionButton
            label="Release number"
            title="Release protection number?"
            description="Call protection stops for this senior and the number is returned. You can get a new number later."
            confirmLabel="Release number"
            action={() => releaseNumber({ seniorId })}
          />
        </div>
        {maskedEscalationTarget === null ? (
          <p className="text-[13px] text-muted-foreground">
            Add a caregiver contact number or a primary family contact to send a
            test alert.
          </p>
        ) : null}
        {testNotice ? (
          <p role="status" className="font-mono text-xs tracking-[0.08em] text-lamp-text uppercase">
            {testNotice}
          </p>
        ) : null}
        <ActionError failure={testCall.failure} />
        <ActionError failure={testAlert.failure} />
        <ActionError failure={provision.failure} />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className={MONO_LABEL}>Protection number</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="space-y-2">
          <Label htmlFor={`area-code-${seniorId}`}>Area code (optional)</Label>
          <Input
            id={`area-code-${seniorId}`}
            value={areaCode}
            onChange={(e) => setAreaCode(e.target.value.replace(/\D/g, "").slice(0, 3))}
            inputMode="numeric"
            maxLength={3}
            placeholder="415"
            className={`${INPUT} sm:w-28`}
          />
        </div>
        <Button
          className={PRIMARY}
          disabled={isBusy || !hasPersonalNumber}
          onClick={() =>
            provision.run(() =>
              getProtectionNumber({
                seniorId,
                areaCode: areaCode === "" ? undefined : areaCode,
              }),
            )
          }
        >
          {isBusy ? "Provisioning…" : hasFailed ? "Try again" : "Get protection number"}
        </Button>
      </div>
      {!hasPersonalNumber ? (
        <p className="text-[13px] text-muted-foreground">
          Save the senior&apos;s personal number first.
        </p>
      ) : null}
      {isProvisioning ? (
        <p role="status" className="text-[13px] text-muted-foreground">
          Setting up this senior&apos;s protection number…
        </p>
      ) : null}
      {provisioningState === "failed" && !provision.failure ? (
        <p role="alert" className="text-xs text-destructive">
          We could not get a protection number. Please try again.
        </p>
      ) : null}
      <ActionError failure={provision.failure} />
    </div>
  );
};
