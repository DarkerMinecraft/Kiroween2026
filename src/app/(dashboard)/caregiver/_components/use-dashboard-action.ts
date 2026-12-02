"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { DashboardActionResult } from "@/app/(dashboard)/caregiver/actions";

/**
 * Runs a caregiver Server Action wrapper inside a transition. On success it
 * clears any error and refreshes the route; on failure it keeps the typed
 * result so the control can show it, and nothing on screen changes.
 */
export const useDashboardAction = () => {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [failure, setFailure] = useState<DashboardActionResult | null>(null);

  const run = (
    action: () => Promise<DashboardActionResult>,
    onSuccess?: (result: DashboardActionResult) => void,
  ) => {
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        setFailure(null);
        onSuccess?.(result);
        router.refresh();
      } else {
        setFailure(result);
      }
    });
  };

  return { run, isPending, failure, clearFailure: () => setFailure(null) };
};
