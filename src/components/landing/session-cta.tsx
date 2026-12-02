import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export type SessionCtaVariant = "nav" | "hero" | "final";

export interface SessionCtaProps {
  /**
   * Dashboard route for the visitor's resolved role (e.g. "/caregiver").
   * `undefined` when signed out or when the role does not resolve.
   */
  readonly dashboardPath: string | undefined;
  /**
   * Where the call to action sits. `nav` is the compact header pair, `hero` is
   * a navy pill on paper, `final` is a lamp pill on the ink panel.
   */
  readonly variant?: SessionCtaVariant;
  /** Extra content (for example a secondary link) shown after the buttons. */
  readonly children?: ReactNode;
}

const PILL =
  "inline-flex min-h-11 items-center justify-center rounded-full text-base font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2";

const PRIMARY_CLASS: Record<SessionCtaVariant, string> = {
  nav: "bg-navy px-5 text-[15px] text-white hover:bg-ink focus-visible:outline-navy",
  hero: "bg-navy px-6 text-white hover:bg-ink focus-visible:outline-navy",
  final: "bg-lamp px-7 text-ink hover:bg-lamp/85 focus-visible:outline-lamp",
};

const SIGN_IN_CLASS: Record<SessionCtaVariant, string> = {
  nav: "px-3.5 text-[15px] font-normal text-ink hover:text-navy focus-visible:outline-navy",
  hero: "",
  final:
    "border border-white/35 px-6 text-white hover:bg-white/10 focus-visible:outline-lamp",
};

/**
 * Session-aware call to action. Shows a dashboard link when `dashboardPath`
 * is defined; otherwise shows sign-up and sign-in links (the hero variant
 * leaves sign-in to the header). Holds no session logic: the caller resolves
 * the session once and passes the result in.
 */
export const SessionCta = ({
  dashboardPath,
  variant = "hero",
  children,
}: SessionCtaProps) => {
  const wrapper = cn(
    "flex flex-wrap items-center gap-3",
    variant === "final" && "justify-center",
    variant === "nav" && "gap-1",
  );

  if (dashboardPath) {
    return (
      <div className={wrapper}>
        <Link href={dashboardPath} className={cn(PILL, PRIMARY_CLASS[variant])}>
          Go to your dashboard
        </Link>
        {children}
      </div>
    );
  }

  const signIn =
    variant === "hero" ? null : (
      <Link href="/login" className={cn(PILL, SIGN_IN_CLASS[variant])}>
        Sign in
      </Link>
    );
  const signUp = (
    <Link
      href="/login?mode=signup"
      className={cn(PILL, PRIMARY_CLASS[variant])}
    >
      Set up Mabel
    </Link>
  );

  return (
    <div className={wrapper}>
      {variant === "nav" ? (
        <>
          {signIn}
          {signUp}
        </>
      ) : (
        <>
          {signUp}
          {signIn}
        </>
      )}
      {children}
    </div>
  );
};
