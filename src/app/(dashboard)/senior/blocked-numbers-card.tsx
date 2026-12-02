"use client";

/**
 * Blocked_Number add/remove controls for the signed-in Senior (Req 10.12).
 * Uses the session-scoped `addMyBlockedNumber` / `removeMyBlockedNumber`
 * actions; a failure shows its message and leaves the list unchanged.
 */

import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  addMyBlockedNumber,
  removeMyBlockedNumber,
  type SeniorBlockedNumberResult,
} from "@/app/actions/senior-self";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface BlockedNumbersCardProps {
  readonly blockedNumbers: readonly { readonly id: string; readonly e164Number: string }[];
}

export const BlockedNumbersCard = ({ blockedNumbers }: BlockedNumbersCardProps) => {
  const [number, setNumber] = useState("");
  const [isPending, startTransition] = useTransition();

  const report = (result: SeniorBlockedNumberResult, message: string): boolean => {
    if (result.ok) {
      toast.success(message);
      return true;
    }
    toast.error(result.message);
    return false;
  };

  const handleAdd = () => {
    startTransition(async () => {
      if (report(await addMyBlockedNumber(number), "Number blocked")) setNumber("");
    });
  };

  const handleRemove = (id: string) => {
    startTransition(async () => {
      report(await removeMyBlockedNumber(id), "Number unblocked");
    });
  };

  return (
    <div className="space-y-4">
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          handleAdd();
        }}
      >
        <Label htmlFor="senior-blocked-number" className="text-[1em]">
          Block a phone number
        </Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="senior-blocked-number"
            value={number}
            onChange={(event) => setNumber(event.target.value)}
            placeholder="+1 555 123 4567"
            autoComplete="off"
            inputMode="tel"
            className="h-auto min-h-12 px-3 text-[1em] md:text-[1em]"
          />
          <Button
            type="submit"
            disabled={isPending || number.trim() === ""}
            className="h-auto min-h-12 px-4 text-[1em]"
          >
            Block
          </Button>
        </div>
      </form>

      {blockedNumbers.length === 0 ? (
        <p>You have not blocked any numbers.</p>
      ) : (
        <ul className="divide-y divide-foreground/20">
          {blockedNumbers.map((blocked) => (
            <li
              key={blocked.id}
              className="flex flex-wrap items-center justify-between gap-2 py-3"
            >
              <span className="break-all font-medium">{blocked.e164Number}</span>
              <Button
                variant="outline"
                disabled={isPending}
                onClick={() => handleRemove(blocked.id)}
                className="h-auto min-h-12 px-4 text-[1em]"
              >
                Unblock
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
