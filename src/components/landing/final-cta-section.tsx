import Link from "next/link";
import { SessionCta } from "@/components/landing/session-cta";

export interface FinalCtaSectionProps {
  /** Dashboard route for the visitor's resolved role, or `undefined`. */
  readonly dashboardPath: string | undefined;
}

/**
 * Last section of the landing page. Repeats the session-aware call to action
 * and holds the page's single, small Partner mention.
 */
export const FinalCtaSection = ({ dashboardPath }: FinalCtaSectionProps) => (
  <section
    aria-labelledby="final-cta-heading"
    className="mx-auto flex w-full max-w-4xl flex-col items-center gap-6 px-6 py-16 text-center sm:py-24"
  >
    <div className="space-y-3">
      <h2
        id="final-cta-heading"
        className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl"
      >
        Protect your parent&apos;s phone today
      </h2>
      <p className="mx-auto max-w-2xl text-base text-muted-foreground sm:text-lg">
        Set up takes a few minutes, and every call after that is screened for you.
      </p>
    </div>

    <SessionCta dashboardPath={dashboardPath} />

    <p className="text-xs text-muted-foreground">
      Run an organization that supports older adults?{" "}
      <Link href="/login" className="underline underline-offset-2">
        Sign in as a partner
      </Link>
    </p>
  </section>
);
