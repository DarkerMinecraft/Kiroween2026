"use client";

import type { DashboardActionResult } from "@/app/(dashboard)/caregiver/actions";
import { ActionError } from "@/app/(dashboard)/caregiver/_components/action-error";
import { useDashboardAction } from "@/app/(dashboard)/caregiver/_components/use-dashboard-action";
import { Button } from "@/components/ui/button";

const EXPORT_FAILURE = "We couldn't prepare your data export. Please try again.";

const fallbackFilename = () => `mabel-data-export-${new Date().toISOString().slice(0, 10)}.json`;

const filenameFrom = (header: string | null) =>
  header?.match(/filename="([^"]+)"/)?.[1] ?? fallbackFilename();

const downloadExport = async (): Promise<DashboardActionResult> => {
  try {
    const response = await fetch("/api/settings/export", { method: "GET", cache: "no-store" });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      return { ok: false, message: body?.error ?? EXPORT_FAILURE };
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filenameFrom(response.headers.get("Content-Disposition"));
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return { ok: true };
  } catch {
    return { ok: false, message: EXPORT_FAILURE };
  }
};

/** Downloads the signed-in user's data as a JSON file. */
export const DownloadDataButton = () => {
  const { run, isPending, failure } = useDashboardAction();

  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        className="h-auto min-h-11 rounded-full border-wire px-5 text-sm font-semibold text-ink hover:bg-sand"
        disabled={isPending}
        onClick={() => run(downloadExport)}
      >
        {isPending ? "Preparing your file…" : "Download my data"}
      </Button>
      <ActionError failure={failure} />
    </div>
  );
};
