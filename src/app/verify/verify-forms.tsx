"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  checkPhoneVerificationCode,
  resendVerificationEmail,
  sendPhoneVerificationCode,
  type VerificationActionResult,
} from "@/app/actions/verification";

const PILL = "h-auto min-h-11 rounded-full px-4 text-sm font-semibold";
const PRIMARY = `${PILL} bg-navy text-white hover:bg-ink`;
const SECONDARY = `${PILL} border border-wire bg-transparent text-ink hover:bg-sand`;

interface Notice {
  readonly tone: "ok" | "error";
  readonly text: string;
  /** Prelude will not text this number: offer the email path and support. */
  readonly blocked?: boolean;
}

const toNotice = (result: VerificationActionResult, okText: string): Notice => {
  if (result.ok) {
    return {
      tone: "ok",
      text: result.pending ? "Phone verification is pending. We will text you when it is ready." : okText,
    };
  }
  const wait = result.retryAfterSeconds
    ? ` You can try again in ${result.retryAfterSeconds} seconds.`
    : "";
  return {
    tone: "error",
    text: `${result.message}${wait}`,
    blocked: result.blocked === true,
  };
};

const NoticeText = ({ notice }: { notice: Notice | null }) =>
  notice ? (
    <p
      role={notice.tone === "error" ? "alert" : "status"}
      className={notice.tone === "error" ? "text-xs text-destructive" : "text-xs text-body"}
    >
      {notice.text}
    </p>
  ) : null;

export const ResendEmailForm = ({ label = "Resend email" }: { label?: string }) => {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [isPending, startTransition] = useTransition();

  const onClick = () =>
    startTransition(async () => {
      setNotice(toNotice(await resendVerificationEmail(), "Verification email sent. Check your inbox."));
    });

  return (
    <div className="space-y-2">
      <Button type="button" className={SECONDARY} disabled={isPending} onClick={onClick}>
        {isPending ? "Sending…" : label}
      </Button>
      <NoticeText notice={notice} />
    </div>
  );
};

export const PhoneCodeForms = ({ supportEmail }: { supportEmail: string | null }) => {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [checkNotice, setCheckNotice] = useState<Notice | null>(null);
  const [sendNotice, setSendNotice] = useState<Notice | null>(null);
  const [isChecking, startChecking] = useTransition();
  const [isSending, startSending] = useTransition();

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    startChecking(async () => {
      const result = await checkPhoneVerificationCode(code);
      setCheckNotice(toNotice(result, "Phone verified."));
      if (result.ok) router.refresh();
    });
  };

  const onSend = () =>
    startSending(async () => {
      setSendNotice(toNotice(await sendPhoneVerificationCode(), "We sent you a new code."));
    });

  return (
    <div className="space-y-4">
      <form onSubmit={onSubmit} className="space-y-2">
        <Label htmlFor="phone-code">6-digit code</Label>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <Input
            id="phone-code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            placeholder="123456"
            className="h-11 rounded-xl bg-card px-3.5 text-base"
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
          />
          <Button type="submit" className={PRIMARY} disabled={isChecking || code.length !== 6}>
            {isChecking ? "Checking…" : "Verify phone"}
          </Button>
        </div>
        <NoticeText notice={checkNotice} />
      </form>
      <div className="space-y-2">
        <Button type="button" className={SECONDARY} disabled={isSending} onClick={onSend}>
          {isSending ? "Sending…" : "Text me a new code"}
        </Button>
        <NoticeText notice={sendNotice} />
        {sendNotice?.blocked ? (
          <p className="rounded-xl bg-sand px-4 py-3 text-sm text-body">
            Verify your email instead, or{" "}
            {supportEmail ? (
              <a className="inline-block py-2 text-navy underline" href={`mailto:${supportEmail}`}>
                contact support
              </a>
            ) : (
              "contact LetsHelp support"
            )}
            .
          </p>
        ) : null}
      </div>
    </div>
  );
};
