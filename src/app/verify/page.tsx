import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getVerificationStatus } from "@/app/actions/verification";
import { isPreludeConfigured } from "@/lib/verification-service";
import { dashboardPathForRole } from "@/lib/role-routing";
import { getActualRole } from "@/lib/session-role";
import { Eyebrow } from "@/components/landing/primitives";
import { PhoneCodeForms, ResendEmailForm } from "./verify-forms";

const PANEL = "rounded-2xl border border-line bg-card p-5";
const H2 = "font-serif text-xl font-medium tracking-[-0.02em]";

interface VerifyPageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

const StatusTag = ({ done }: { done: boolean }) => (
  <span
    className={`font-mono text-[11px] tracking-[0.1em] uppercase ${done ? "text-muted-foreground" : "text-lamp-text"}`}
  >
    {done ? "Done" : "To do"}
  </span>
);

export const VerifyContent = async ({ searchParams }: VerifyPageProps) => {
  const state = await getActualRole();
  if (state.status === "signed_out") redirect("/login");
  if (state.status === "no_role") redirect("/post-auth");

  const status = await getVerificationStatus();
  if (state.role === "senior" || (status.emailVerified && status.phoneVerified)) {
    redirect(dashboardPathForRole(state.role));
  }

  const { email } = await searchParams;
  const emailParam = Array.isArray(email) ? email[0] : email;
  const preludeReady = isPreludeConfigured();
  const supportEmail = process.env.SUPPORT_EMAIL?.trim() || null;

  return (
    <main className="min-h-screen bg-paper px-4 py-10 text-ink">
      <div className="mx-auto max-w-xl space-y-5">
        <header>
          <Eyebrow>Mabel · Verify your account</Eyebrow>
          <h1 className="mt-2 font-serif text-3xl font-medium tracking-[-0.02em]">
            Confirm your email and phone
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            We need both before you can open your dashboard.
          </p>
        </header>

        {emailParam === "confirmed" ? (
          <p role="status" className="rounded-2xl border border-line bg-sand px-5 py-4 text-sm">
            Your email is confirmed.
          </p>
        ) : null}
        {emailParam === "invalid" ? (
          <p role="alert" className="rounded-2xl border border-lamp bg-lamp/15 px-5 py-4 text-sm">
            That link is invalid or has expired. Send yourself a new one below.
          </p>
        ) : null}

        <section aria-labelledby="email-heading" className={PANEL}>
          <div className="flex items-center justify-between gap-3">
            <h2 id="email-heading" className={H2}>
              Email
            </h2>
            <StatusTag done={status.emailVerified} />
          </div>
          {status.emailVerified ? (
            <p className="mt-3 text-sm text-body">Your email is verified.</p>
          ) : (
            <div className="mt-3 space-y-3">
              <p className="text-sm text-body">Open the link we emailed you. It works for 24 hours.</p>
              <ResendEmailForm label={emailParam === "invalid" ? "Send a new link" : "Resend email"} />
            </div>
          )}
        </section>

        <section aria-labelledby="phone-heading" className={PANEL}>
          <div className="flex items-center justify-between gap-3">
            <h2 id="phone-heading" className={H2}>
              Phone
            </h2>
            <StatusTag done={status.phoneVerified} />
          </div>
          {status.phoneVerified ? (
            <p className="mt-3 text-sm text-body">Your phone is verified.</p>
          ) : (
            <div className="mt-3 space-y-3">
              <p className="text-sm text-body">
                We text a 6-digit code to{" "}
                <span className="font-mono">{status.maskedPhone || "your phone"}</span>.
              </p>
              {preludeReady ? (
                <PhoneCodeForms supportEmail={supportEmail} />
              ) : (
                <p role="status" className="rounded-xl bg-sand px-4 py-3 text-sm">
                  Phone verification is pending. We will text you when it is ready.
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
};

/** Session, status and search params are runtime data, so they stream inside Suspense. */
const VerifyPage = ({ searchParams }: VerifyPageProps) => (
  <Suspense fallback={<main className="min-h-screen bg-paper" />}>
    <VerifyContent searchParams={searchParams} />
  </Suspense>
);

export default VerifyPage;
