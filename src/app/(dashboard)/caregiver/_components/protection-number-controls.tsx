"use client";

import { useState } from "react";
import {
  getProtectionNumber,
  releaseNumber,
  sendTestAlert,
  sendTestCall,
} from "@/app/(dashboard)/caregiver/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ActionError } from "./action-error";
import { ConfirmActionButton } from "./confirm-action-button";
import { useDashboardAction } from "./use-dashboard-action";

export interface ProtectionNumberControlsProps {
  readonly seniorId: string;
  readonly provisioningState: string;
  readonly protectionNumber: string | null;
  readonly hasPersonalNumber: boolean;
  /** Masked Escalation_Target; the test alert is offered only when one exists. */
  readonly maskedEscalationTarget: string | null;
}

/** Get / copy / release the Protection_Number, plus Send test call and Send test alert. */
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
        <div className="space-y-1">
          <p className="text-sm font-medium">Protection number</p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-base">{protectionNumber}</span>
            <Button size="sm" variant="outline" onClick={copy}>
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            On the senior&apos;s phone, turn on call forwarding to this number so
            incoming calls are screened first.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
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
            size="sm"
            variant="outline"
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
          <p className="text-xs text-muted-foreground">
            Add a caregiver contact number or a primary family contact to send a
            test alert.
          </p>
        ) : null}
        {testNotice ? (
          <p role="status" className="text-xs text-muted-foreground">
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
      <p className="text-sm font-medium">Protection number</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="space-y-1">
          <Label htmlFor={`area-code-${seniorId}`}>Area code (optional)</Label>
          <Input
            id={`area-code-${seniorId}`}
            value={areaCode}
            onChange={(e) => setAreaCode(e.target.value.replace(/\D/g, "").slice(0, 3))}
            inputMode="numeric"
            maxLength={3}
            placeholder="415"
            className="sm:w-28"
          />
        </div>
        <Button
          size="lg"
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
        <p className="text-xs text-muted-foreground">
          Save the senior&apos;s personal number first.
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
