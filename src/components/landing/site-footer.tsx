import { Wrap } from "@/components/landing/primitives";

/** Footer with LetsHelp attribution and the figures' sources. */
export const SiteFooter = () => (
  <footer className="bg-paper py-10">
    <Wrap className="flex flex-wrap items-center justify-between gap-4 text-sm text-muted-foreground">
      <span className="flex items-center gap-2.5">
        <svg width="20" height="20" viewBox="0 0 34 34" aria-hidden="true">
          <circle cx="17" cy="17" r="15" fill="none" stroke="#1E3A5F" strokeWidth="2.5" />
          <circle cx="17" cy="17" r="6" fill="#F2B33D" />
        </svg>
        <span>
          <span className="font-serif text-[17px] text-ink">Mabel</span> is a{" "}
          <a href="https://letshelp-black.vercel.app/" className="text-navy underline">
            LetsHelp
          </a>{" "}
          service.
        </span>
      </span>
      <span className="font-mono text-xs">Figures: FTC and FBI IC3 reports, 2024.</span>
    </Wrap>
  </footer>
);
