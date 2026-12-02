"use client";

import { useState, useTransition } from "react";
import { startCheckout } from "@/app/(dashboard)/caregiver/actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AddSeniorForm } from "./add-senior-form";

const PILL = "h-auto min-h-11 rounded-full px-6 text-sm font-semibold";
const PRIMARY = `${PILL} bg-navy text-white hover:bg-ink`;

export interface AddSeniorButtonProps {
  /** Paid seats not yet used by a senior. */
  readonly availableSeats: number;
  /** Family plan monthly price, in cents. */
  readonly priceCents: number;
  /** Open the dialog on first render, e.g. right after a payment. */
  readonly defaultOpen?: boolean;
  readonly label?: string;
  readonly className?: string;
}

const formatMonthlyPrice = (cents: number): string => `$${(cents / 100).toFixed(2)}/month`;

/**
 * "Add senior" entry point. With a paid seat it opens the add-senior dialog.
 * Without one it sends the caregiver to Stripe Checkout first.
 */
export const AddSeniorButton = ({
  availableSeats,
  priceCents,
  defaultOpen = false,
  label = "Add senior",
  className,
}: AddSeniorButtonProps) => {
  const [open, setOpen] = useState(defaultOpen && availableSeats > 0);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const hasSeat = availableSeats > 0;

  const goToCheckout = () => {
    setError(null);
    startTransition(async () => {
      const result = await startCheckout();
      if (result.ok && result.url) {
        window.location.assign(result.url);
        return;
      }
      setError(result.message ?? "Could not start checkout. Please try again.");
    });
  };

  return (
    <div className="space-y-2">
      <Button
        type="button"
        disabled={isPending}
        onClick={hasSeat ? () => setOpen(true) : goToCheckout}
        className={className ?? PRIMARY}
      >
        {isPending
          ? "Opening checkout…"
          : hasSeat
            ? label
            : `${label} · ${formatMonthlyPrice(priceCents)}`}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-alert">
          {error}
        </p>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] gap-5 overflow-y-auto bg-card p-6 text-base sm:max-w-xl">
          <DialogHeader className="gap-1.5 pr-8">
            <DialogTitle className="font-serif text-2xl font-medium tracking-[-0.02em]">
              Add your senior
            </DialogTitle>
            <DialogDescription className="text-sm leading-normal">
              Your payment is confirmed. Enter your senior&apos;s details to set up their
              account.
            </DialogDescription>
          </DialogHeader>
          <AddSeniorForm onAdded={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
};
