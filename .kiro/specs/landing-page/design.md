# Design Document

## Overview

The landing page is a single React Server Component tree rendered at `/` from `src/app/page.tsx`. It replaces the current single-hero-plus-feature-grid page with five ordered sections — Hero, Problem, Solution, How It Works, Final CTA — built from extracted, named section components under `src/components/landing/`. The page keeps its existing session-resolution logic (`auth.api.getSession`, `resolveRole`, `instant = false`) and threads the resolved `dashboardPath` into a single `SessionCta` component rendered twice (hero and final CTA), satisfying Requirement 7.5's "resolve once, pass to both" constraint without duplicating the session-aware branching.

Cited statistics live in one typed, co-located data module (`src/components/landing/statistics.ts`) rather than inline JSX, so the Problem section renders declaratively from data and the source citations stay auditable in one place.

Before writing code, the implementer reads the relevant guide(s) in `node_modules/next/dist/docs/` per `AGENTS.md`, since the installed Next.js major version may have changed APIs or conventions the training data doesn't reflect.

## Architecture

```
src/app/page.tsx                         (RSC, default export, orchestrates sections)
src/components/landing/
  hero-section.tsx                       (Requirement 2)
  problem-section.tsx                    (Requirement 3)
  solution-section.tsx                   (Requirement 4, 8)
  how-it-works-section.tsx               (Requirement 5)
  final-cta-section.tsx                  (Requirement 6, 8)
  session-cta.tsx                        (Requirement 7)
  statistics.ts                          (Requirement 3 data module)
```

All section components are Server Components (no `use client`); none hold interactive client state, so no Suspense/client boundary is needed anywhere on this page. `SessionCta` takes the resolved `dashboardPath: string | undefined` as a prop — it contains no hooks and no session logic of its own, keeping the session read in `page.tsx` as the single place Requirement 7.5 and 7.6 apply to.

### Component responsibility table

| Component | Renders | Reads |
|---|---|---|
| `Home` (`page.tsx`) | `<main>` wrapping the five sections in order | session, role, `DASHBOARD_PATH_BY_ROLE` |
| `HeroSection` | `h1`, product name, supporting paragraph, `<SessionCta>` | none (pure props) |
| `ProblemSection` | `h2`, `STATISTICS` as a list of statistic cards with source attribution | `STATISTICS` from `statistics.ts` |
| `SolutionSection` | `h2`, 3–4 capability items, optional Partner mention | none (pure props) |
| `HowItWorksSection` | `h2`, `<ol>` of 3–4 steps | none (pure props) |
| `FinalCtaSection` | `h2`, one sentence, `<SessionCta>`, optional Partner mention | `dashboardPath` prop |
| `SessionCta` | `Dashboard_Button` or `Sign_In_Link`/`Sign_Up_Link` | `dashboardPath` prop |

Exactly one of `SolutionSection` and `FinalCtaSection` renders the Partner mention (Requirement 8.3); the design places it in `FinalCtaSection` since that keeps `SolutionSection` focused purely on product capabilities drawn from the README, and the final section is the natural "one more thing before you go" slot. `SolutionSection` therefore takes no Partner-related prop.

## Components and Interfaces

### `src/app/page.tsx`

```tsx
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { resolveRole } from "@/lib/authz";
import { ROLES } from "@/lib/constants";
import { HeroSection } from "@/components/landing/hero-section";
import { ProblemSection } from "@/components/landing/problem-section";
import { SolutionSection } from "@/components/landing/solution-section";
import { HowItWorksSection } from "@/components/landing/how-it-works-section";
import { FinalCtaSection } from "@/components/landing/final-cta-section";

export const instant = false;

const DASHBOARD_PATH_BY_ROLE: Record<string, string> = {
  [ROLES.caregiver]: "/caregiver",
  [ROLES.senior]: "/senior",
  [ROLES.partner]: "/partner",
};

const Home = async () => {
  const session = await auth.api.getSession({ headers: await headers() });
  const role = session ? await resolveRole(session.user.id) : null;
  const dashboardPath = role ? DASHBOARD_PATH_BY_ROLE[role] : undefined;

  return (
    <main className="flex flex-1 flex-col">
      <HeroSection dashboardPath={dashboardPath} />
      <ProblemSection />
      <SolutionSection />
      <HowItWorksSection />
      <FinalCtaSection dashboardPath={dashboardPath} />
    </main>
  );
};

export default Home;
```

This preserves the existing session-read shape from the current `page.tsx` (Requirement 7.6) and resolves it exactly once per request (Requirement 7.5).

### `src/components/landing/session-cta.tsx`

```tsx
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface SessionCtaProps {
  readonly dashboardPath: string | undefined;
}

export const SessionCta = ({ dashboardPath }: SessionCtaProps) => {
  if (dashboardPath) {
    return (
      <Link href={dashboardPath} className={cn(buttonVariants({ size: "lg" }))}>
        Go to your dashboard
      </Link>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <Link href="/login" className={cn(buttonVariants({ size: "lg" }))}>
        Sign in
      </Link>
      <Link
        href="/login?mode=signup"
        className={cn(buttonVariants({ size: "lg", variant: "outline" }))}
      >
        Create an account
      </Link>
    </div>
  );
};
```

`dashboardPath` is `undefined` both for a signed-out visitor (Requirement 7.3) and for a signed-in visitor whose role doesn't resolve (Requirement 7.4), so both cases correctly fall through to the sign-in/sign-up branch without a separate "unresolved role" state to track.

### `src/components/landing/statistics.ts`

```ts
export type ApprovedSource = "FTC" | "FBI IC3";

export interface Statistic {
  /** The headline figure as displayed, e.g. "$4.8 billion". */
  readonly value: string;
  /** What the figure measures, in the same terms as the source. */
  readonly label: string;
  readonly source: ApprovedSource;
  /** Reporting year or period as stated by the source, e.g. "2024". */
  readonly period: string;
  /** Deep link to the specific source page/report confirmed at implementation time. */
  readonly sourceUrl: string;
}

export const STATISTICS: readonly Statistic[] = [
  // Populated at implementation time; see "Sourcing statistics" below.
  // Each entry must be confirmed against its sourceUrl before being added.
];
```

`ProblemSection` renders `STATISTICS.length` statistic cards and asserts (in a unit test, not at runtime) that the count is between 2 and 4 and that at least one entry has `source === "FTC"` and one has `source === "FBI IC3"` (Requirement 3.1, 3.5). Keeping this as a plain typed array, not JSX, satisfies Requirement 3.7 ("one typed data structure") and makes the FTC/IC3 minimum trivially testable without rendering.

### `src/components/landing/problem-section.tsx`

```tsx
import { STATISTICS } from "@/components/landing/statistics";

export const ProblemSection = () => (
  <section aria-labelledby="problem-heading" className="mx-auto w-full max-w-4xl px-6 py-16">
    <h2 id="problem-heading" className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">
      Phone scams target seniors every day
    </h2>
    <ul className="mt-8 grid gap-4 sm:grid-cols-2">
      {STATISTICS.map((stat) => (
        <li key={stat.sourceUrl} className="rounded-lg border p-4">
          <p className="text-3xl font-semibold">{stat.value}</p>
          <p className="mt-1 text-sm text-muted-foreground">{stat.label}</p>
          <p className="mt-3 text-xs text-muted-foreground">
            {stat.source}, {stat.period} —{" "}
            <a
              href={stat.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              Source
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </p>
        </li>
      ))}
    </ul>
  </section>
);
```

The visible "(opens in a new tab)" indication (Requirement 9.6) is screen-reader text plus the underline convention already used for links leaving the site; an icon from the installed Hugeicons set may be substituted at implementation time without changing the contract.

### `src/components/landing/solution-section.tsx`, `how-it-works-section.tsx`, `final-cta-section.tsx`

Each follows the same shape as the current `FEATURES` card grid: a local `readonly` array of typed items (`SolutionItem`, `HowItWorksStep`) mapped into `Card` (solution) or `<ol><li>` (how-it-works, per Requirement 5.4) elements. `FinalCtaSection` additionally renders the single Partner mention as a `<p className="text-xs text-muted-foreground">` wrapping a `<Link href="/login">`, satisfying Requirements 8.1, 8.2 and 8.3.

```ts
interface SolutionItem {
  readonly title: string;
  readonly description: string; // ≤ 30 words, enforced by unit test, not types
}

interface HowItWorksStep {
  readonly title: string;
  readonly description: string; // ≤ 25 words, enforced by unit test, not types
}
```

Word-count ceilings (Requirement 2.3, 4.5, 5.3) are content constraints, not types the compiler can enforce; they're checked by a unit test that counts words in each static array entry, so a future content edit that regresses the limit fails CI instead of relying on review.

## Data Models

No persisted data model changes. The only new data shape is the `Statistic` interface above, which is build-time static content, not a database model — it is not added to `prisma/schema.prisma`.

## Sourcing statistics (Requirement 3)

Requirement 3.8 requires excluding any statistic that cannot be confirmed against its source at implementation time, so this design fixes the *process*, not the final figures:

1. **Candidate sources.** At implementation time, pull current figures from:
   - FBI IC3's published Elder Fraud material — the annual `IC3 Annual Report` PDF published at `ic3.gov` (the most recent one at implementation time), which breaks out complaints and losses for the 60+ age group, and/or the `ic3.gov` elder-fraud outreach brochure. As of this writing, the [2024 IC3 Annual Report](https://www.ic3.gov/AnnualReport/Reports/2024_IC3Report.pdf) reports that individuals 60+ filed over 147,000 complaints with more than $4.8 billion in reported losses, a 43% year-over-year increase ([FBI Philadelphia field office summary](https://www.fbi.gov/contact-us/field-offices/philadelphia/news/fbi-philadelphia-recognizes-national-senior-fraud-awareness-day-1)).
   - The FTC's `Protecting Older Adults` report to Congress (published at `ftc.gov`, most recent edition at implementation time) and/or the FTC `Consumer Sentinel Network Data Book`, which report fraud-loss totals and the median loss figure for the 60+ group. At the time of this writing, FTC reporting places 2024 losses for consumers 60+ near $2.4–2.8 billion with a reported median loss of $900 for that group ($2,210 when the first contact was by phone) — see the FTC's [Protecting Older Consumers report](https://www.ftc.gov/system/files/ftc_gov/pdf/federal-trade-commission-protecting-older-adults-report_102024.pdf) and coverage in [AARP's summary](https://www.aarp.org/money/scams-fraud/older-adults-ftc-fraud-report/) of the underlying FTC data.
   - *Content was rephrased for compliance with licensing restrictions; the figures above are illustrative of currently available numbers and must be re-verified, not copied as final, at implementation time, since IC3 and FTC publish updated annual figures on a yearly cycle.*

2. **Confirmation step, per statistic.** Before adding a `Statistic` entry to `statistics.ts`:
   - Open the exact source URL that will become `sourceUrl`.
   - Copy the figure, its unit, its population (e.g., "ages 60+"), and its reporting period directly from that page — not from a secondary article — into `value`, `label`, and `period` (Requirement 3.4).
   - If the figure cannot be located on that exact page at that exact URL, do not add the statistic (Requirement 3.8); pick a different, confirmable figure from the same source instead.
   - Avoid rounding or rephrasing that implies more precision or a causal claim the source doesn't make (Requirement 3.9) — e.g., report "$4.8 billion in reported losses" rather than "scams cost seniors $4.8 billion," since the source figure is reported losses, not total cost.

3. **Minimum coverage.** Select at least one confirmed FTC statistic and one confirmed FBI IC3 statistic, and 0–2 additional confirmed statistics from either source, to land in the required 2–4 range (Requirement 3.1, 3.5).

4. **Stability.** Because IC3 and FTC republish these reports annually, `period` must always be recorded (not implied) so the page never states a figure without the year it reports on, independent of when the report was fetched.

This process is a build-time/content step; no runtime fetch of FTC/IC3 data occurs, since Requirement 3.7 fixes the statistics as static data in the repository, and a runtime dependency on external government sites would add latency and an availability risk to every page render.

## Error Handling

The page has no client-side interactivity and no form submission, so there is no new error-handling surface beyond what `page.tsx` already has:

- `auth.api.getSession` and `resolveRole` can each reject. The existing `page.tsx` does not currently catch these; this design doesn't change that behavior — a failure propagates to the nearest error boundary (there is no `error.tsx` at the app root today, matching the current app's behavior for this route). Introducing one is out of scope for this page redesign.
- A malformed or unreachable `sourceUrl` is a content-authoring mistake, not a runtime error; it's caught by the confirmation step above, not by code.
- No new Server Actions, API routes, or mutations are introduced, so there is no new failure mode to handle at the data layer.

## Testing Strategy

**Unit tests** (`*.test.ts(x)`, Vitest with Node environment per `vitest.config.mts`; a DOM-needing test opts in with a `// @vitest-environment jsdom` comment):

- `statistics.test.ts`: `STATISTICS` has length 2–4; contains at least one entry with `source === "FTC"` and one with `source === "FBI IC3"`; every entry's `sourceUrl` is a well-formed `https://` URL.
- `solution-section` / `how-it-works-section` content tests: each static content array has the required item count (3–4) and each description is within its word-cap (30 words for solution items, 25 for how-it-works steps).
- `session-cta.test.tsx`: given `dashboardPath="/caregiver"`, renders only the dashboard link with that `href`; given `dashboardPath=undefined`, renders both the `/login` and `/login?mode=signup` links and omits the dashboard link.
- `page.test.tsx` (if the existing project pattern of mocking `@/lib/auth` and `@/lib/authz` is followed, as in `provisioning.test.ts`): covers the four session/role combinations in Requirement 7.1–7.4 end to end — signed out; signed in with each of the three resolvable roles; signed in with no resolvable role — asserting the rendered CTA and, for resolvable roles, the exact dashboard path.

**Property-based tests** (fast-check, ≥100 iterations, tagged with `Feature: landing-page, Property N: ...`): see Correctness Properties below; Property 1 and 2 are the properties with real input variation (arbitrary role/session combinations) worth randomizing. The remaining acceptance criteria are structural/static-content checks better served by the unit tests above (EXAMPLE/SMOKE-classified in the prework), since they don't vary meaningfully with generated input.

**No E2E/browser tests** are introduced by this design; the existing project has no Playwright/Cypress setup, and accessibility checks (contrast, heading order, viewport behavior) are manual/Lighthouse-driven per Requirement 9, not unit-testable.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Session CTA renders the dashboard link exactly when a dashboard path resolves

For any value of `dashboardPath` that is either `undefined` or a non-empty string, `SessionCta` renders a single link to that path with no `Sign_In_Link` or `Sign_Up_Link` when `dashboardPath` is defined, and renders exactly the `Sign_In_Link` (`/login`) and `Sign_Up_Link` (`/login?mode=signup`) with no dashboard link when `dashboardPath` is `undefined`.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4**

### Property 2: Resolved role always maps to the matching dashboard path

For any simulated session/role combination — no session; a session with role Caregiver, Senior, or Partner; or a session whose role resolves to `null` — the `dashboardPath` computed by the page is `undefined` when there is no session or no resolvable role, and is exactly `/caregiver`, `/senior`, or `/partner` when the role resolves to Caregiver, Senior, or Partner respectively, and this same value is passed to both rendered `SessionCta` instances.

**Validates: Requirements 7.1, 7.4, 7.5**

### Property 3: Statistic population never exceeds the approved-source minimum-and-range invariant

For any array assigned to `STATISTICS`, if the array satisfies the project's content tests, then its length is between 2 and 4 inclusive, and the multiset of `source` values contains at least one `"FTC"` and at least one `"FBI IC3"`.

**Validates: Requirements 3.1, 3.5**

