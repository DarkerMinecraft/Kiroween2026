import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export interface SessionCtaProps {
  /**
   * Dashboard route for the visitor's resolved role (e.g. "/caregiver").
   * `undefined` when signed out or when the role does not resolve.
   */
  readonly dashboardPath: string | undefined;
}

/**
 * Session-aware call to action. Shows a dashboard link when `dashboardPath`
 * is defined; otherwise shows sign-in and sign-up links. Holds no session
 * logic: the caller resolves the session once and passes the result in.
 */
export const SessionCta = ({ dashboardPath }: SessionCtaProps) => {
  if (dashboardPath) {
    return (
      <Link href={dashboardPath} className={buttonVariants({ size: "lg" })}>
        Go to your dashboard
      </Link>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <Link href="/login" className={buttonVariants({ size: "lg" })}>
        Sign in
      </Link>
      <Link
        href="/login?mode=signup"
        className={buttonVariants({ size: "lg", variant: "outline" })}
      >
        Create an account
      </Link>
    </div>
  );
};
