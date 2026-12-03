"use client";

import { cancelMySubscription, resumeMySubscription } from "@/app/actions/settings-billing";
import { ActionError } from "@/app/(dashboard)/caregiver/_components/action-error";
import { ConfirmActionButton } from "@/app/(dashboard)/caregiver/_components/confirm-action-button";
import { useDashboardAction } from "@/app/(dashboard)/caregiver/_components/use-dashboard-action";
import { Button } from "@/components/ui/button";

export interface SubscriptionButtonProps {
  readonly subscriptionId: string;
  /** Period end already formatted for display, or null when unknown. */
  readonly periodEndLabel: string | null;
}

/** Confirms, then schedules cancellation at the end of the current period. */
export const CancelSubscriptionButton = ({
  subscriptionId,
  periodEndLabel,
}: SubscriptionButtonProps) => (
  <ConfirmActionButton
    label="Cancel subscription"
    title="Cancel this subscription?"
    description={
      periodEndLabel
        ? `Protection stays on until ${periodEndLabel}, the end of the current billing period. It will not renew after that, and no refund is given for the remaining time.`
        : "Protection stays on until the end of the current billing period. It will not renew after that, and no refund is given for the remaining time."
    }
    confirmLabel="Cancel at period end"
    action={() => cancelMySubscription(subscriptionId)}
  />
);

/** Clears a scheduled cancellation so the subscription renews. */
export const KeepSubscriptionButton = ({
  subscriptionId,
  periodEndLabel,
}: SubscriptionButtonProps) => {
  const { run, isPending, failure } = useDashboardAction();

  return (
    <div className="space-y-2">
      {periodEndLabel ? (
        <p className="text-sm text-body">Ends on {periodEndLabel}.</p>
      ) : null}
      <Button
        className="h-auto min-h-11 rounded-full bg-navy px-5 text-sm font-semibold text-white hover:bg-ink"
        disabled={isPending}
        onClick={() => run(() => resumeMySubscription(subscriptionId))}
      >
        {isPending ? "Keeping subscription…" : "Keep subscription"}
      </Button>
      <ActionError failure={failure} />
    </div>
  );
};
