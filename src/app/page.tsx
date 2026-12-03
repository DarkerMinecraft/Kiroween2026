import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { resolveRole } from "@/lib/authz";
import { ROLES } from "@/lib/constants";
import { SiteNav } from "@/components/landing/site-nav";
import { HeroSection } from "@/components/landing/hero-section";
import { ProblemSection } from "@/components/landing/problem-section";
import { SolutionSection } from "@/components/landing/solution-section";
import { HowItWorksSection } from "@/components/landing/how-it-works-section";
import { FamiliesSection } from "@/components/landing/families-section";
import { FaqSection } from "@/components/landing/faq-section";
import { FinalCtaSection } from "@/components/landing/final-cta-section";
import { SiteFooter } from "@/components/landing/site-footer";

/**
 * Marketing home page for Mabel by LetsHelp (`/`).
 *
 * A React Server Component that renders the nav, hero, stats, how it works, scenario picker, families,
 * FAQ, final CTA and footer. The session and effective role are
 * resolved once per request and the resulting dashboard path is passed to each
 * session-aware call-to-action instance (nav, hero and final CTA). Next.js requires
 * the page component to be the file's default export, defined here as an
 * arrow-function const per the workspace App Router file-convention exception.
 */

/**
 * This page reads the Better Auth session (via `headers()`) to decide between
 * the sign-in and dashboard calls-to-action, so under Cache Components it can't
 * be prerendered into the static shell. Opt it into a blocking server render
 * rather than streaming the whole page behind a Suspense boundary.
 */
export const instant = false;

/** Maps an effective role to its dashboard path for the "go to dashboard" link. */
const DASHBOARD_PATH_BY_ROLE: Record<string, string> = {
  [ROLES.caregiver]: "/caregiver",
  [ROLES.senior]: "/senior",
  [ROLES.partner]: "/partner",
};

interface HomeProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const Home = async ({ searchParams }: HomeProps) => {
  const { accountDeleted } = await searchParams;
  const showDeleted = accountDeleted === "1";
  const session = await auth.api.getSession({ headers: await headers() });

  // Point the signed-in call-to-action at the account's own dashboard. A
  // hardcoded `/caregiver` would bounce a Senior or Partner back here, since
  // each dashboard gates on role server-side. An account with no profile yet
  // has no dashboard, so it falls through to the signed-out call-to-action.
  const role = session ? await resolveRole(session.user.id) : null;
  const dashboardPath = role ? DASHBOARD_PATH_BY_ROLE[role] : undefined;

  return (
    <>
      {showDeleted ? (
        <div
          role="status"
          className="border-b border-line bg-sand px-4 py-3 text-center text-sm text-ink"
        >
          Your account and its data have been deleted.
        </div>
      ) : null}
      <SiteNav dashboardPath={dashboardPath} />
      <main className="flex flex-1 flex-col">
        <HeroSection dashboardPath={dashboardPath} />
        <ProblemSection />
        <HowItWorksSection />
        <SolutionSection />
        <FamiliesSection />
        <FaqSection />
        <FinalCtaSection dashboardPath={dashboardPath} />
      </main>
      <SiteFooter />
    </>
  );
};

export default Home;
