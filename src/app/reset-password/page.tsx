"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { MabelMark } from "@/components/landing/site-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Choose-a-password page (`/reset-password`).
 *
 * A Senior lands here from the emailed invite link (`?token=...`) and chooses
 * their own password. Without a token, or with an expired one, the page offers
 * to email a fresh link. The reply never says whether the email has an account.
 */

const INPUT = "h-11 rounded-xl bg-card px-3.5 text-base";
const PRIMARY =
  "h-auto min-h-11 w-full rounded-full bg-navy px-6 text-base font-semibold text-white hover:bg-ink";
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

const SetPasswordForm = ({ token }: { token: string }) => {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [isPending, setIsPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (password.length < MIN_PASSWORD_LENGTH)
      return setError("Password must be at least 8 characters");
    if (password.length > MAX_PASSWORD_LENGTH)
      return setError("Password must be at most 128 characters");
    if (password !== confirm) return setError("The two passwords do not match");
    setError(null);
    setIsPending(true);
    const { error: resetError } = await authClient.resetPassword({
      newPassword: password,
      token,
    });
    setIsPending(false);
    setPassword("");
    setConfirm("");
    if (resetError) return setError("This link is invalid or has expired. Ask for a new one.");
    setDone(true);
  };

  if (done)
    return (
      <div className="space-y-4">
        <p role="status" className="rounded-xl bg-sand px-4 py-3 text-sm">
          Your password is saved. You can sign in now.
        </p>
        <Link
          href="/login"
          className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-navy px-6 text-base font-semibold text-white hover:bg-ink"
        >
          Go to sign in
        </Link>
      </div>
    );

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="new-password">New password</Label>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          className={INPUT}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <p className="text-[13px] text-muted-foreground">At least 8 characters.</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="confirm-password">Type it again</Label>
        <Input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          className={INPUT}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
      </div>
      {error && (
        <p role="alert" className="text-[13px] font-medium text-alert">
          {error}
        </p>
      )}
      <Button type="submit" disabled={isPending || !password || !confirm} className={PRIMARY}>
        {isPending ? "Saving…" : "Save password"}
      </Button>
    </form>
  );
};

const RequestLinkForm = ({ expired }: { expired: boolean }) => {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [isPending, setIsPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setIsPending(true);
    await authClient.requestPasswordReset({
      email: email.trim(),
      redirectTo: "/reset-password",
    });
    setIsPending(false);
    setSent(true);
  };

  if (sent)
    return (
      <p role="status" className="rounded-xl bg-sand px-4 py-3 text-sm">
        If that email has an account, we sent a link to choose a password. Check your inbox.
      </p>
    );

  return (
    <form onSubmit={submit} className="space-y-4">
      {expired && (
        <p role="alert" className="rounded-xl bg-sand px-4 py-3 text-sm">
          That link is invalid or has expired. We can email you a new one.
        </p>
      )}
      <div className="space-y-2">
        <Label htmlFor="reset-email">Email</Label>
        <Input
          id="reset-email"
          type="email"
          autoComplete="email"
          autoCapitalize="none"
          className={INPUT}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>
      <Button type="submit" disabled={isPending || !email.trim()} className={PRIMARY}>
        {isPending ? "Sending…" : "Email me a link"}
      </Button>
    </form>
  );
};

const ResetPasswordContent = () => {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const hasInvalidToken = searchParams.get("error") !== null;

  return (
    <div className="w-full max-w-sm">
      <Link href="/" className="mb-8 flex items-center gap-3 text-ink no-underline">
        <MabelMark />
        <span className="font-serif text-[26px] font-semibold tracking-[-0.01em]">Mabel</span>
      </Link>
      <p className="mb-3 font-mono text-xs tracking-[0.12em] text-lamp-text uppercase">
        Your password
      </p>
      <h1 className="font-serif text-4xl font-medium tracking-[-0.02em] text-ink">
        Choose your password
      </h1>
      <p className="mt-3 text-[15px] leading-relaxed text-body">
        {token
          ? "Pick a password you will remember. Only you will know it."
          : "Enter your email and we will send a link to choose a password."}
      </p>
      <div className="mt-8 rounded-2xl border border-line bg-card p-5">
        {token && !hasInvalidToken ? (
          <SetPasswordForm token={token} />
        ) : (
          <RequestLinkForm expired={hasInvalidToken} />
        )}
      </div>
    </div>
  );
};

const ResetPasswordPage = () => (
  <main className="flex flex-1 items-center justify-center bg-paper px-4 py-10">
    <Suspense>
      <ResetPasswordContent />
    </Suspense>
  </main>
);

export default ResetPasswordPage;
