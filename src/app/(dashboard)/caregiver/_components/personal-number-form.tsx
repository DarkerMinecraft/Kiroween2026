"use client";

import { useState } from "react";
import { updatePersonalNumber } from "@/app/(dashboard)/caregiver/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ActionError } from "./action-error";
import { useDashboardAction } from "./use-dashboard-action";

export interface PersonalNumberFormProps {
  readonly seniorId: string;
  /** Masked saved number; the full number is never sent to the browser. */
  readonly maskedPersonalNumber: string | null;
}

/** Shows the masked Personal_Number and lets the Caregiver replace it. */
export const PersonalNumberForm = ({
  seniorId,
  maskedPersonalNumber,
}: PersonalNumberFormProps) => {
  const { run, isPending, failure } = useDashboardAction();
  const [value, setValue] = useState("");

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () => updatePersonalNumber({ seniorId, personalNumber: value }),
          () => setValue(""),
        );
      }}
    >
      <Label htmlFor={`personal-number-${seniorId}`}>
        Personal number{" "}
        <span className="font-normal text-muted-foreground">
          ({maskedPersonalNumber ?? "not saved"})
        </span>
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={`personal-number-${seniorId}`}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="+1 555 123 4567"
          inputMode="tel"
          autoComplete="off"
        />
        <Button type="submit" size="lg" disabled={isPending || value.trim() === ""}>
          {isPending ? "Saving…" : maskedPersonalNumber ? "Change" : "Save"}
        </Button>
      </div>
      <ActionError failure={failure} />
    </form>
  );
};
