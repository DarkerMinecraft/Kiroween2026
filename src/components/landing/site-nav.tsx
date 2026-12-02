import Link from "next/link";
import { SessionCta } from "@/components/landing/session-cta";
import { Wrap } from "@/components/landing/primitives";

const NAV_LINKS = [
  { href: "#how", label: "How it works" },
  { href: "#hears", label: "What Mabel hears" },
  { href: "#families", label: "For families" },
  { href: "#faq", label: "FAQ" },
] as const;

/** Circular switchboard mark: outer ring, dashed wire ring, amber lamp. */
export const MabelMark = ({ size = 34 }: { readonly size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 34 34" aria-hidden="true">
    <circle cx="17" cy="17" r="15" fill="none" stroke="#1E3A5F" strokeWidth="2" />
    <circle
      cx="17"
      cy="17"
      r="9"
      fill="none"
      stroke="#1E3A5F"
      strokeWidth="1.5"
      strokeDasharray="2 3"
    />
    <circle cx="17" cy="17" r="5" fill="#F2B33D" />
  </svg>
);

/**
 * LetsHelp strip plus the main navigation. Nav links hide below 900px; the
 * session-aware call to action stays.
 */
export const SiteNav = ({
  dashboardPath,
}: {
  readonly dashboardPath: string | undefined;
}) => (
  <>
    <div className="bg-ink font-mono text-xs tracking-wide text-white/80">
      <Wrap className="flex flex-wrap items-center justify-between gap-x-4 py-2.5">
        <span>A NEW SERVICE FROM LETSHELP</span>
        <a
          href="https://letshelp-black.vercel.app/"
          className="text-lamp no-underline hover:underline"
        >
          Visit LetsHelp →
        </a>
      </Wrap>
    </div>
    <header className="border-b border-line bg-paper">
      <nav
        aria-label="Main"
        className="mx-auto flex h-[76px] w-full max-w-[1200px] items-center justify-between gap-6 px-4 min-[900px]:px-10"
      >
        <Link href="#top" className="flex items-center gap-3 text-ink no-underline">
          <MabelMark />
          <span className="flex flex-col leading-none">
            <span className="font-serif text-[26px] font-semibold tracking-[-0.01em]">
              Mabel
            </span>
            <span className="mt-1 font-mono text-[10px] tracking-[0.12em] text-muted-foreground">
              BY LETSHELP
            </span>
          </span>
        </Link>
        <div className="hidden gap-8 text-[15px] min-[900px]:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-ink no-underline hover:text-navy hover:underline"
            >
              {link.label}
            </a>
          ))}
        </div>
        <SessionCta dashboardPath={dashboardPath} variant="nav" />
      </nav>
    </header>
  </>
);
