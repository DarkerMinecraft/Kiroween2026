"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { addSenior } from "@/app/(dashboard)/caregiver/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ActionError } from "./action-error";
import { useDashboardAction } from "./use-dashboard-action";

const INPUT = "h-11 rounded-xl bg-card px-3.5 text-base";
const PILL = "h-auto min-h-11 rounded-full px-5 text-sm font-semibold";

/**
 * Add senior form. The caregiver never sets a password: the senior gets an
 * emailed link and chooses their own. On success the new Senior is selected in
 * the dashboard.
 */
export const AddSeniorForm = ({ onAdded }: { onAdded?: () => void }) => {
  const router = useRouter();
  const { run, isPending, failure } = useDashboardAction();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [personalNumber, setPersonalNumber] = useState("");

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    run(
      () => addSenior({
          name,
          email: email.trim(),
          personalNumber,
        }),
      (result) => {
        setName("");
        setEmail("");
        setPersonalNumber("");
        onAdded?.();
        if (result.seniorId) router.push(`/caregiver?senior=${result.seniorId}`);
      },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor="add-senior-name">Name</Label>
        <Input
          id="add-senior-name"
          className={INPUT}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
          required
        />
        <ActionError failure={failure} field="name" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="add-senior-email">Email</Label>
        <Input
          id="add-senior-email"
          type="email"
          className={INPUT}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="off"
          required
        />
        <ActionError failure={failure} field="email" />
      </div>
      <p className="text-sm text-muted-foreground sm:col-span-2">
        We email your senior a link to choose their own password, and text a code to the personal number. They can change both later from their account page.
      </p>
      <div className="space-y-2">
        <Label htmlFor="add-senior-personal-number">Personal number</Label>
        <Input
          id="add-senior-personal-number"
          className={INPUT}
          value={personalNumber}
          onChange={(e) => setPersonalNumber(e.target.value)}
          placeholder="+1 555 123 4567"
          inputMode="tel"
          autoComplete="off"
          required
        />
        <ActionError failure={failure} field="personalNumber" />
      </div>
      <div className="space-y-2 sm:col-span-2">
        <ActionError
          failure={failure}
          exclude={["name", "email", "personalNumber"]}
        />
        <Button
          type="submit"
          disabled={isPending}
          className={`${PILL} bg-navy text-white hover:bg-ink`}
        >
          {isPending ? "Adding…" : "Add senior"}
        </Button>
      </div>
    </form>
  );
};
