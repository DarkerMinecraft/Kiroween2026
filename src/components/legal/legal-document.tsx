import type { ReactNode } from "react";
import Link from "next/link";
import { Wrap } from "@/components/landing/primitives";
import { MabelMark } from "@/components/landing/site-nav";
import { SiteFooter } from "@/components/landing/site-footer";
import { formatLegalDate, LEGAL_LAST_UPDATED } from "@/lib/legal";

interface LegalDocumentProps {
  readonly eyebrow: string;
  readonly title: string;
  readonly intro: string;
  readonly sections: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly children: ReactNode;
}

/** Page shell shared by the Terms of Service and the Privacy Policy. */
export const LegalDocument = ({
  eyebrow,
  title,
  intro,
  sections,
  children,
}: LegalDocumentProps) => (
  <>
    <header className="border-b border-line bg-paper">
      <Wrap className="flex h-[76px] items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-3 text-ink no-underline">
          <MabelMark />
          <span className="font-serif text-[26px] font-semibold tracking-[-0.01em]">Mabel</span>
        </Link>
        <nav aria-label="Legal" className="flex gap-1 text-sm">
          <Link href="/terms" className="inline-flex min-h-11 items-center px-3 text-navy underline-offset-4 hover:underline">
            Terms
          </Link>
          <Link href="/privacy" className="inline-flex min-h-11 items-center px-3 text-navy underline-offset-4 hover:underline">
            Privacy
          </Link>
        </nav>
      </Wrap>
    </header>
    <main className="flex-1 bg-paper py-12 min-[900px]:py-16">
      <Wrap>
        <article className="mx-auto max-w-[720px]">
          <p className="mb-4 font-mono text-xs tracking-[0.12em] text-lamp-text uppercase">{eyebrow}</p>
          <h1 className="font-serif text-4xl leading-[1.05] font-medium tracking-[-0.02em] text-ink min-[900px]:text-5xl">
            {title}
          </h1>
          <p className="mt-4 font-mono text-xs tracking-[0.08em] text-muted-foreground uppercase">
            Last updated {formatLegalDate(LEGAL_LAST_UPDATED)}
          </p>
          <p className="mt-6 text-base leading-relaxed text-body">{intro}</p>

          <nav aria-label="On this page" className="mt-8 rounded-2xl border border-line bg-card p-5">
            <p className="font-mono text-[11px] tracking-[0.1em] text-muted-foreground uppercase">
              On this page
            </p>
            <ol className="mt-3 grid gap-x-8 text-sm min-[900px]:grid-cols-2">
              {sections.map((section, index) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="inline-flex min-h-11 items-center text-navy underline-offset-4 hover:underline"
                  >
                    {index + 1}. {section.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <div className="mt-4 divide-y divide-line">{children}</div>
        </article>
      </Wrap>
    </main>
    <SiteFooter />
  </>
);

interface LegalSectionProps {
  readonly id: string;
  readonly title: string;
  readonly children: ReactNode;
}

/** A numbered-by-position section of a legal document. */
export const LegalSection = ({ id, title, children }: LegalSectionProps) => (
  <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-6 space-y-3 py-8">
    <h2
      id={`${id}-heading`}
      className="font-serif text-2xl font-medium tracking-[-0.02em] text-ink"
    >
      {title}
    </h2>
    {children}
  </section>
);

/** Body paragraph. */
export const LegalP = ({ children }: { readonly children: ReactNode }) => (
  <p className="text-base leading-relaxed text-body">{children}</p>
);

/** Bulleted list. */
export const LegalList = ({ children }: { readonly children: ReactNode }) => (
  <ul className="list-disc space-y-2 pl-5 text-base leading-relaxed text-body marker:text-navy">
    {children}
  </ul>
);

/** Inline mailto link. */
export const LegalMail = ({ address }: { readonly address: string }) => (
  <a href={`mailto:${address}`} className="text-navy underline underline-offset-4">
    {address}
  </a>
);
