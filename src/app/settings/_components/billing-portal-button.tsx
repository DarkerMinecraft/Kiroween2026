"use client";

import { openBillingPortal } from "@/app/actions/settings-billing";
import { ActionError } from "@/app/(dashboard)/caregiver/_components/action-error";
import { useDashboardAction } from "@/app/(dashboard)/caregiver/_components/use-dashboard-action";
import { Button } from "@/components/ui/button";

/** Opens the Stripe billing portal for the signed-in account. */
export const BillingPortalButton = () => {
  const { run, isPending, failure } = useDashboardAction();

  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        className="h-auto min-h-11 rounded-full border-wire px-5 text-sm font-semibold text-ink hover:bg-sand"
        disabled={isPending}
        onClick={() =>
          run(
            () => openBillingPortal(),
            (result) => {
              if (result.url) window.location.assign(result.url);
            },
          )
        }
      >
        {isPending ? "Opening billing…" : "Manage billing and payment method"}
      </Button>
      <ActionError failure={failure} />
    </div>
  );
};
