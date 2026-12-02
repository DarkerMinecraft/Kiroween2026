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
 * Add senior form. Typed values survive a failure except the password; on
 * success the new Senior is selected in the dashboard.
 */
export const AddSeniorForm = ({ onAdded }: { onAdded?: () => void }) => {
  const router = useRouter();
  const { run, isPending, failure } = useDashboardAction();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [personalNumber, setPersonalNumber] = useState("");

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submittedPassword = password;
    // Clear the password up front; it is never kept after an attempt.
    setPassword("");
    run(
      () => addSenior({
          name,
          email: email.trim() || undefined,
          username: username.trim() || undefined,
          password: submittedPassword,
          personalNumber,
        }),
      (result) => {
        setName("");
        setEmail("");
        setUsername("");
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
        />
        <ActionError failure={failure} field="email" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="add-senior-username">Username</Label>
        <Input
          id="add-senior-username"
          className={INPUT}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
        />
        <ActionError failure={failure} field="username" />
      </div>
      <p className="text-sm text-muted-foreground sm:col-span-2">
        Enter an email, a username, or both. A username lets your senior sign in without an email.
      </p>
      <div className="space-y-2">
        <Label htmlFor="add-senior-password">Password</Label>
        <Input
          id="add-senior-password"
          type="password"
          className={INPUT}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          required
        />
        <ActionError failure={failure} field="password" />
      </div>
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
          exclude={["name", "email", "username", "password", "personalNumber"]}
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
