"use client";

/**
 * Blocked_Number add/remove controls for the Caregiver_Dashboard (Req 2.1,
 * 2.3). Server Actions own validation and Care_Link scoping; a failure shows a
 * toast and leaves the list untouched. Numbers are shown masked.
 */

import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  addBlockedNumber,
  removeBlockedNumber,
} from "@/app/(dashboard)/caregiver/actions";
import type { BlockedNumberResult } from "@/app/actions/blocked-numbers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { maskPhoneNumber } from "@/lib/dashboard/mask-phone";

const PILL = "h-auto min-h-11 rounded-full px-4 text-sm font-semibold";

export interface BlockedNumberItem {
  readonly id: string;
  readonly e164Number: string;
}

export interface BlockedNumbersManagerProps {
  readonly caregiverUserId: string;
  readonly seniorId: string;
  readonly blockedNumbers: readonly BlockedNumberItem[];
}

export const BlockedNumbersManager = ({
  caregiverUserId,
  seniorId,
  blockedNumbers,
}: BlockedNumbersManagerProps) => {
  const [number, setNumber] = useState("");
  const [isPending, startTransition] = useTransition();

  const reportResult = (result: BlockedNumberResult, message: string): boolean => {
    if (result.ok) {
      toast.success(message);
      return true;
    }
    toast.error(result.message);
    return false;
  };

  const handleAdd = () => {
    startTransition(async () => {
      const result = await addBlockedNumber({ caregiverUserId, seniorId, number });
      if (reportResult(result, "Number blocked")) setNumber("");
    });
  };

  const handleRemove = (blockedNumberId: string) => {
    startTransition(async () => {
      const result = await removeBlockedNumber({
        caregiverUserId,
        seniorId,
        blockedNumberId,
      });
      reportResult(result, "Number unblocked");
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-end gap-2">
        <div className="flex-1 space-y-2">
          <Label htmlFor="blocked-number">Block a number</Label>
          <Input
            id="blocked-number"
            value={number}
            onChange={(event) => setNumber(event.target.value)}
            placeholder="+1 555 123 4567"
            autoComplete="off"
            inputMode="tel"
          />
        </div>
        <Button
          variant="outline"
          className={PILL}
          onClick={handleAdd}
          disabled={isPending || number.trim() === ""}
        >
          Block
        </Button>
      </div>

      {blockedNumbers.length === 0 ? (
        <p className="text-sm text-muted-foreground">No blocked numbers.</p>
      ) : (
        <ul className="divide-y divide-line">
          {blockedNumbers.map((blocked) => (
            <li
              key={blocked.id}
              className="flex items-center justify-between gap-4 py-2"
            >
              <span className="font-mono text-[13px]">{maskPhoneNumber(blocked.e164Number)}</span>
              <Button
                variant="ghost"
                className={`${PILL} border border-line font-normal text-body`}
                onClick={() => handleRemove(blocked.id)}
                disabled={isPending}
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
