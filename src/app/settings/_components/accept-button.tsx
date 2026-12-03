"use client";

import { acceptCurrentLegalVersion } from "@/app/actions/acceptance";
import { ActionError } from "@/app/(dashboard)/caregiver/_components/action-error";
import { useDashboardAction } from "@/app/(dashboard)/caregiver/_components/use-dashboard-action";
import { Button } from "@/components/ui/button";

/** Records acceptance of the current Terms and Privacy Policy. */
export const AcceptButton = () => {
  const { run, isPending, failure } = useDashboardAction();

  return (
    <div className="space-y-2">
      <Button
        className="h-auto min-h-11 rounded-full bg-navy px-5 text-sm font-semibold text-white hover:bg-ink"
        disabled={isPending}
        onClick={() => run(() => acceptCurrentLegalVersion())}
      >
        {isPending ? "Saving…" : "Accept the current Terms and Privacy Policy"}
      </Button>
      <ActionError failure={failure} />
    </div>
  );
};
