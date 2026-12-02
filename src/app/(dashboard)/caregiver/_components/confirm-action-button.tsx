"use client";

import { useState } from "react";
import type { DashboardActionResult } from "@/app/(dashboard)/caregiver/actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ActionError } from "./action-error";
import { useDashboardAction } from "./use-dashboard-action";

export interface ConfirmActionButtonProps {
  readonly label: string;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly action: () => Promise<DashboardActionResult>;
  /** Called after the action succeeds (e.g. to leave a now-unlinked Senior). */
  readonly onSuccess?: () => void;
}

/** A destructive button that asks for confirmation in a dialog before running its action. */
export const ConfirmActionButton = ({
  label,
  title,
  description,
  confirmLabel,
  action,
  onSuccess,
}: ConfirmActionButtonProps) => {
  const [open, setOpen] = useState(false);
  const { run, isPending, failure, clearFailure } = useDashboardAction();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) clearFailure();
      }}
    >
      <DialogTrigger
        render={
          <Button size="sm" variant="destructive">
            {label}
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <ActionError failure={failure} />
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={isPending}>
            Keep
          </Button>
          <Button
            variant="destructive"
            disabled={isPending}
            onClick={() =>
              run(action, () => {
                setOpen(false);
                onSuccess?.();
              })
            }
          >
            {isPending ? "Working…" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
