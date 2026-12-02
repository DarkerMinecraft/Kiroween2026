"use client";

import { useState } from "react";
import {
  addContactNumber,
  deleteContactNumber,
  makeContactNumberPrimary,
} from "@/app/(dashboard)/caregiver/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { maskPhoneNumber } from "@/lib/dashboard/mask-phone";
import { ActionError } from "./action-error";
import { useDashboardAction } from "./use-dashboard-action";

const INPUT = "h-11 rounded-xl bg-card px-3.5 text-base";
const PILL = "h-auto min-h-11 rounded-full px-4 text-sm font-semibold";

export interface ContactNumberItem {
  readonly id: string;
  readonly label: string | null;
  readonly isPrimary: boolean;
  readonly maskedNumber: string;
}

/** Caregiver_Contact_Number form and list with set-primary and remove. */
export const ContactNumbersManager = ({
  numbers,
}: {
  readonly numbers: readonly ContactNumberItem[];
}) => {
  const add = useDashboardAction();
  const row = useDashboardAction();
  const [phoneNumber, setPhoneNumber] = useState("");
  const [label, setLabel] = useState("");

  return (
    <div className="space-y-4">
      <form
        className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          add.run(
            () =>
              addContactNumber({
                phoneNumber,
                label: label.trim() === "" ? undefined : label,
              }),
            () => {
              setPhoneNumber("");
              setLabel("");
            },
          );
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="contact-number-phone">Your phone number</Label>
          <Input
            id="contact-number-phone"
            className={INPUT}
            value={phoneNumber}
            onChange={(e) => setPhoneNumber(e.target.value)}
            placeholder="+1 555 123 4567"
            inputMode="tel"
            autoComplete="off"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="contact-number-label">Label (optional)</Label>
          <Input
            id="contact-number-label"
            className={INPUT}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={50}
            placeholder="Mobile"
          />
        </div>
        <Button
          type="submit"
          className={`${PILL} bg-navy text-white hover:bg-ink`}
          disabled={add.isPending || phoneNumber.trim() === ""}
        >
          {add.isPending ? "Saving…" : "Add number"}
        </Button>
      </form>
      <ActionError failure={add.failure} />

      {numbers.length === 0 ? (
        <p className="text-sm text-muted-foreground">No contact numbers saved yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {numbers.map((number) => (
            <li
              key={number.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-mono text-[13px]">
                  {maskPhoneNumber(number.maskedNumber)}
                </span>
                {number.label ? (
                  <span className="text-[13px] text-muted-foreground">{number.label}</span>
                ) : null}
                {number.isPrimary ? (
                  <span className="rounded-full border border-wire px-2 py-0.5 font-mono text-[11px] tracking-[0.08em] uppercase">
                    Primary
                  </span>
                ) : null}
              </p>
              <div className="flex gap-1">
                {number.isPrimary ? null : (
                  <Button
                    variant="ghost"
                    className={`${PILL} font-normal text-navy`}
                    disabled={row.isPending}
                    onClick={() =>
                      row.run(() => makeContactNumberPrimary({ contactNumberId: number.id }))
                    }
                  >
                    Make primary
                  </Button>
                )}
                <Button
                  variant="ghost"
                  className={`${PILL} border border-line font-normal text-body`}
                  disabled={row.isPending}
                  onClick={() => row.run(() => deleteContactNumber({ contactNumberId: number.id }))}
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ActionError failure={row.failure} />
    </div>
  );
};
