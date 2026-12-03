"use client";

import { useRouter } from "next/navigation";
import {
  cancelSubscription,
  confirmConsent,
  revokeConsent,
  startCheckout,
  unlinkSenior,
} from "@/app/(dashboard)/caregiver/actions";
import { Button } from "@/components/ui/button";
import { ActionError } from "./action-error";
import { ConfirmActionButton } from "./confirm-action-button";
import { useDashboardAction } from "./use-dashboard-action";

const PILL = "h-auto min-h-11 rounded-full px-5 text-sm font-semibold";
const PRIMARY = `${PILL} bg-navy text-white hover:bg-ink`;
const SECONDARY = `${PILL} border-line bg-card text-ink`;
const MONO_LABEL = "font-mono text-[11px] tracking-[0.1em] text-muted-foreground uppercase";

export interface ConsentSubscriptionControlsProps {
  readonly seniorId: string;
  readonly hasValidConsent: boolean;
  readonly hasProtectionNumber: boolean;
  /** Current Subscription state, or null when none. */
  readonly subscriptionState: string | null;
  readonly familyPlanPriceCents: number;
}

/** Formats cents as a monthly dollar price, e.g. 1499 -> "$14.99/month". */
const formatMonthlyPrice = (cents: number): string =>
  `$${(cents / 100).toFixed(2)}/month`;

/** Consent, Subscription and Unlink controls for one Senior. */
export const ConsentSubscriptionControls = ({
  seniorId,
  hasValidConsent,
  hasProtectionNumber,
  subscriptionState,
  familyPlanPriceCents,
}: ConsentSubscriptionControlsProps) => {
  const router = useRouter();
  const consent = useDashboardAction();
  const subscribe = useDashboardAction();
  const hasSubscription =
    subscriptionState !== null && subscriptionState !== "canceled";

  return (
    <div className="divide-y divide-line">
      <div className="space-y-2 pb-4">
        <p className={MONO_LABEL}>Consent</p>
        <p className="text-sm text-body">
          {hasValidConsent
            ? "Consent to screen this senior's calls is on record."
            : "Confirm that the senior agrees to have their calls screened."}
        </p>
        {hasValidConsent ? (
          <Button
            variant="outline"
            className={SECONDARY}
            disabled={consent.isPending}
            onClick={() => consent.run(() => revokeConsent({ seniorId }))}
          >
            {consent.isPending ? "Working…" : "Withdraw consent"}
          </Button>
        ) : (
          <Button
            className={PRIMARY}
            disabled={consent.isPending || !hasProtectionNumber}
            onClick={() => consent.run(() => confirmConsent({ seniorId }))}
          >
            {consent.isPending ? "Working…" : "Confirm consent"}
          </Button>
        )}
        {!hasValidConsent && !hasProtectionNumber ? (
          <p className="text-[13px] text-muted-foreground">
            Get a protection number before confirming consent.
          </p>
        ) : null}
        <ActionError failure={consent.failure} />
      </div>

      <div className="space-y-2 py-4">
        <p className={MONO_LABEL}>Subscription</p>
        {hasSubscription ? (
          <ConfirmActionButton
            label="Cancel subscription"
            title="Cancel subscription?"
            description="Protection for this senior continues until the end of the current billing period, then stops. You can keep the subscription any time before then from Settings."
            confirmLabel="Cancel subscription"
            action={() => cancelSubscription({ seniorId })}
          />
        ) : (
          <Button
            className={PRIMARY}
            disabled={subscribe.isPending}
            onClick={() =>
              subscribe.run(
                async () => {
                  const result = await startCheckout({ seniorId });
                  if (result.ok && result.url) window.location.assign(result.url);
                  return result;
                },
              )
            }
          >
            {subscribe.isPending
              ? "Opening checkout…"
              : `Subscribe · ${formatMonthlyPrice(familyPlanPriceCents)}`}
          </Button>
        )}
        <ActionError failure={subscribe.failure} />
      </div>

      <div className="pt-4">
        <ConfirmActionButton
          label="Unlink senior"
          title="Unlink this senior?"
          description="You will no longer see this senior or manage their protection."
          confirmLabel="Unlink senior"
          action={() => unlinkSenior({ seniorId })}
          onSuccess={() => router.push("/caregiver")}
        />
      </div>
    </div>
  );
};
