"use client";

/**
 * "Call my caregiver" control (Req 10.13). The page renders it only while an
 * Escalation_Target exists; the action re-checks that on the server.
 */

import { useTransition } from "react";
import { toast } from "sonner";

import { callMyCaregiver } from "@/app/actions/senior-self";
import { Button } from "@/components/ui/button";

export const CallCaregiverButton = () => {
  const [isPending, startTransition] = useTransition();

  const handleClick = () => {
    startTransition(async () => {
      const result = await callMyCaregiver();
      if (result.ok) toast.success("We are calling your caregiver now");
      else toast.error(result.message);
    });
  };

  return (
    <Button
      onClick={handleClick}
      disabled={isPending}
      className="h-auto min-h-14 w-full px-4 text-[1.1em]"
    >
      {isPending ? "Calling…" : "Call my caregiver"}
    </Button>
  );
};
