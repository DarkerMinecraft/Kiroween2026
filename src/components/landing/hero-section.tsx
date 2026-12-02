import { Em, Lamp, Wrap } from "@/components/landing/primitives";
import { SessionCta } from "@/components/landing/session-cta";

export const HERO_PARAGRAPH =
  "Mabel is an AI switchboard operator for your parent's phone. She screens strangers before it rings, listens when a call turns risky, and whispers a warning only your parent can hear.";

const HERO_REASSURANCES = [
  "No app to learn",
  "Keeps the phone they have",
  "You see every call",
] as const;

const LABEL = "font-mono text-[11px] tracking-[0.08em] text-white/60";

/** Static mock of a live call: transcript, whisper block and status chips. */
const LiveCallMock = () => (
  <div
    className="rounded-[20px] bg-ink p-5 text-white min-[900px]:p-7"
    role="img"
    aria-label="Example live call. A caller claiming to be a grandchild asks for bail money. Mabel whispers a warning that only the parent hears."
  >
    <div aria-hidden="true">
      <div className="flex items-center justify-between font-mono text-xs tracking-[0.08em] text-white/70">
        <span className="flex items-center gap-2.5">
          <Lamp className="size-[9px]" />
          LINE 1 · LIVE CALL
        </span>
        <span>2:14 PM</span>
      </div>
      <div className="mt-5 flex items-baseline justify-between gap-3 border-b border-white/10 pb-[18px]">
        <span className="font-serif text-[22px]">Unknown caller</span>
        <span className="font-mono text-[13px] text-white/70">(202) ••• 0199</span>
      </div>
      <div className="mt-5 flex flex-col gap-[18px]">
        <div className="grid grid-cols-[84px_1fr] gap-3">
          <span className={`${LABEL} pt-[3px]`}>CALLER</span>
          <span className="text-base leading-normal text-white/90">
            Grandma? It&apos;s Danny. I&apos;m in trouble and I need you to wire bail
            money tonight. Don&apos;t tell Mom.
          </span>
        </div>
        <div className="grid grid-cols-[84px_1fr] gap-3">
          <span className={`${LABEL} pt-[3px]`}>MARGARET</span>
          <span className="text-base leading-normal text-white/90">
            Oh no, sweetheart. How much do you need?
          </span>
        </div>
        <div className="rounded-[14px] bg-lamp px-5 py-[18px] text-ink">
          <p className="flex items-center gap-2 font-mono text-[11px] font-medium tracking-[0.08em]">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 8.5a6 6 0 1 1 12 0c0 3.5-3 4.5-3 7.5a3 3 0 0 1-6 0" />
              <path d="M10 9a2 2 0 1 1 4 0" />
            </svg>
            WHISPER · ONLY MARGARET HEARS THIS
          </p>
          <p className="mt-2.5 font-serif text-[19px] leading-[1.4]">
            “Operator here. This sounds like a grandchild-in-trouble scam. They
            rush you so you won&apos;t check. Hang up and call Danny on the number
            you know.”
          </p>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap gap-2 font-mono text-xs">
        <span className="rounded-full bg-white/10 px-3 py-[7px]">Risk 90</span>
        <span className="rounded-full bg-white/10 px-3 py-[7px]">
          Calling Maria (daughter)
        </span>
        <span className="rounded-full border border-lamp/60 px-3 py-[7px] text-lamp">
          Press 1 to join
        </span>
      </div>
    </div>
  </div>
);

/** Landing hero: headline, session-aware CTA, and a live-call mock. */
export const HeroSection = ({
  dashboardPath,
}: {
  readonly dashboardPath: string | undefined;
}) => (
  <section id="top" className="pt-14 pb-16 min-[900px]:pt-[88px] min-[900px]:pb-24">
    <Wrap className="grid items-center gap-10 min-[900px]:grid-cols-[1.05fr_.95fr] min-[900px]:gap-[72px]">
      <div>
        <p className="mb-7 flex items-center gap-2.5 font-mono text-xs tracking-[0.12em] text-muted-foreground">
          <Lamp />
          SCAM PROTECTION FOR THE HOME PHONE
        </p>
        <h1 className="text-[46px] leading-[1.02] tracking-[-0.025em] min-[900px]:text-[76px]">
          Every call to Mom goes through <Em>Mabel</Em> first.
        </h1>
        <p className="mt-7 max-w-[520px] text-lg leading-[1.55] text-body min-[900px]:text-xl">
          {HERO_PARAGRAPH}
        </p>
        <div className="mt-10">
          <SessionCta dashboardPath={dashboardPath} variant="hero">
            <a
              href="#hears"
              className="inline-flex min-h-11 items-center justify-center rounded-full border border-wire px-[22px] text-base font-semibold text-ink no-underline hover:bg-sand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy"
            >
              Hear a whisper →
            </a>
          </SessionCta>
        </div>
        <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
          {HERO_REASSURANCES.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
      <LiveCallMock />
    </Wrap>
  </section>
);
