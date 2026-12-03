"use client";

/**
 * "My account" controls for the signed-in Senior: choose a new password and
 * choose their phone number. A new number must be confirmed with a text code.
 * Sizes use `em` and theme variables so the Senior's text size and contrast
 * preferences apply.
 */
import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import {
  changeMyPhoneNumber,
} from "@/app/actions/senior-self";
import {
  checkPhoneVerificationCode,
  sendPhoneVerificationCode,
} from "@/app/actions/verification";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface AccountCardProps {
  readonly email: string;
  readonly phoneNumber: string | null;
  readonly phoneVerified: boolean;
}

const FIELD = "h-auto min-h-12 px-3 text-[1em] md:text-[1em]";
const ACTION = "h-auto min-h-12 px-4 text-[1em]";
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

const PasswordForm = () => {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (next.length < MIN_PASSWORD_LENGTH)
      return setError("Your new password must be at least 8 characters.");
    if (next.length > MAX_PASSWORD_LENGTH)
      return setError("Your new password must be at most 128 characters.");
    if (next !== confirm) return setError("The two new passwords do not match.");
    setError(null);
    startTransition(async () => {
      const { error: changeError } = await authClient.changePassword({
        currentPassword: current,
        newPassword: next,
        revokeOtherSessions: true,
      });
      setCurrent("");
      setNext("");
      setConfirm("");
      if (changeError) return setError("Your current password is not correct.");
      toast.success("Password changed");
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3" aria-labelledby="account-password-heading">
      <h3 id="account-password-heading" className="font-semibold">
        Change your password
      </h3>
      <div className="space-y-2">
        <Label htmlFor="account-current-password" className="text-[1em]">
          Current password
        </Label>
        <Input
          id="account-current-password"
          type="password"
          autoComplete="current-password"
          className={FIELD}
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="account-new-password" className="text-[1em]">
          New password
        </Label>
        <Input
          id="account-new-password"
          type="password"
          autoComplete="new-password"
          className={FIELD}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="account-confirm-password" className="text-[1em]">
          Type the new password again
        </Label>
        <Input
          id="account-confirm-password"
          type="password"
          autoComplete="new-password"
          className={FIELD}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
      </div>
      {error && (
        <p role="alert" className="font-medium text-destructive">
          {error}
        </p>
      )}
      <Button
        type="submit"
        disabled={isPending || !current || !next || !confirm}
        className={ACTION}
      >
        {isPending ? "Saving…" : "Save new password"}
      </Button>
    </form>
  );
};

const PhoneForm = ({
  phoneNumber,
  phoneVerified,
}: {
  phoneNumber: string | null;
  phoneVerified: boolean;
}) => {
  const router = useRouter();
  const [number, setNumber] = useState("");
  const [code, setCode] = useState("");
  const [isPending, startTransition] = useTransition();

  const saveNumber = (event: FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      const result = await changeMyPhoneNumber(number);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setNumber("");
      toast.success(
        result.codeSent
          ? "Phone number saved. We texted you a code."
          : "Phone number saved. We will text you a code when it is ready.",
      );
      router.refresh();
    });
  };

  const checkCode = (event: FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      const result = await checkPhoneVerificationCode(code);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setCode("");
      toast.success("Phone confirmed");
      router.refresh();
    });
  };

  const resendCode = () =>
    startTransition(async () => {
      const result = await sendPhoneVerificationCode();
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(result.pending ? "Texting is not ready yet." : "We texted you a new code.");
    });

  return (
    <div className="space-y-4">
      <h3 className="font-semibold">Your phone number</h3>
      <p>
        <span className="font-semibold break-all">{phoneNumber ?? "Not saved yet"}</span>
        {phoneNumber && (
          <span className="text-[0.9em] text-muted-foreground">
            {phoneVerified ? " (confirmed)" : " (not confirmed yet)"}
          </span>
        )}
      </p>
      <form onSubmit={saveNumber} className="space-y-2">
        <Label htmlFor="account-phone" className="text-[1em]">
          Choose a new phone number
        </Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="account-phone"
            className={FIELD}
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            placeholder="+1 555 123 4567"
            inputMode="tel"
            autoComplete="tel"
          />
          <Button type="submit" disabled={isPending || number.trim() === ""} className={ACTION}>
            Save number
          </Button>
        </div>
        <p className="text-[0.9em] text-muted-foreground">
          Calls we protect are passed on to this number. We text a code to confirm it.
        </p>
      </form>
      {phoneNumber && !phoneVerified && (
        <form onSubmit={checkCode} className="space-y-2">
          <Label htmlFor="account-phone-code" className="text-[1em]">
            6-digit code from the text
          </Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="account-phone-code"
              className={FIELD}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
            />
            <Button type="submit" disabled={isPending || code.length !== 6} className={ACTION}>
              Confirm phone
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={resendCode}
              className={ACTION}
            >
              Text me a new code
            </Button>
          </div>
        </form>
      )}
    </div>
  );
};

export const AccountCard = ({ email, phoneNumber, phoneVerified }: AccountCardProps) => (
  <div className="space-y-6">
    <p>
      You sign in with <span className="font-semibold break-all">{email}</span>.
    </p>
    <PasswordForm />
    <PhoneForm phoneNumber={phoneNumber} phoneVerified={phoneVerified} />
  </div>
);
