import { Lamp, Wrap } from "@/components/landing/primitives";
import { SessionCta } from "@/components/landing/session-cta";

/** Closing call to action on an ink panel, with a small Partner sign-in link. */
export const FinalCtaSection = ({
  dashboardPath,
}: {
  readonly dashboardPath: string | undefined;
}) => (
  <section
    aria-labelledby="final-cta-heading"
    className="bg-ink py-20 text-white min-[900px]:py-28"
  >
    <Wrap className="text-center">
      <Lamp className="size-3.5 ring-[7px]" />
      <h2
        id="final-cta-heading"
        className="mx-auto mt-8 max-w-[820px] text-[40px] leading-[1.04] tracking-[-0.02em] min-[900px]:text-[60px]"
      >
        Give them a second set of ears{" "}
        <em className="font-medium text-lamp italic">on every call.</em>
      </h2>
      <p className="mx-auto mt-5 max-w-[520px] text-lg leading-[1.55] text-white/80">
        Set up takes a few minutes. Every call after that goes through Mabel.
      </p>
      <div className="mt-10">
        <SessionCta dashboardPath={dashboardPath} variant="final" />
      </div>
      <p className="mt-7 text-xs text-white/70 min-[900px]:text-sm">
        Run an organization that supports older adults?{" "}
        <a href="/login" className="inline-block py-2 text-lamp underline">
          Sign in as a partner
        </a>
      </p>
    </Wrap>
  </section>
);
