import { SessionCta } from "@/components/landing/session-cta";

export interface HeroSectionProps {
  /** Dashboard route for the visitor's resolved role, or `undefined`. */
  readonly dashboardPath: string | undefined;
}

/** Supporting paragraph under the headline. Capped at 40 words (Requirement 2.3). */
export const HERO_PARAGRAPH =
  "Senior Call Shield screens inbound calls, connects the people your senior knows, and quietly turns away spam and fraud, so every ring is one you can trust.";

/**
 * First section of the landing page. Holds the page's only `h1`, the product
 * name, one supporting paragraph, and the session-aware call to action.
 * Contains no Partner content.
 */
export const HeroSection = ({ dashboardPath }: HeroSectionProps) => (
  <section
    aria-labelledby="hero-heading"
    className="mx-auto flex w-full max-w-4xl flex-col items-center gap-8 px-6 py-16 text-center sm:py-24"
  >
    <div className="space-y-4">
      <p className="text-sm font-medium tracking-wide text-muted-foreground uppercase">
        Senior Call Shield
      </p>
      <h1
        id="hero-heading"
        className="font-heading text-4xl font-semibold tracking-tight sm:text-5xl"
      >
        Keep your parent safe from scam and unwanted calls.
      </h1>
      <p className="mx-auto max-w-2xl text-base text-muted-foreground sm:text-lg">
        {HERO_PARAGRAPH}
      </p>
    </div>

    <SessionCta dashboardPath={dashboardPath} />
  </section>
);
