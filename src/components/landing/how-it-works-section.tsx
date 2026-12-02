import type { ReactNode } from "react";
import { Em, Eyebrow, Wrap } from "@/components/landing/primitives";
import { cn } from "@/lib/utils";

export interface HowItWorksStep {
  readonly id: string;
  readonly label: string;
  readonly title: string;
  readonly description: string;
}

export const HOW_IT_WORKS_STEPS: readonly HowItWorksStep[] = [
  {
    id: "screen",
    label: "01 · BEFORE IT RINGS",
    title: "Mabel screens strangers",
    description:
      "Unknown callers talk to Mabel first. She asks who they are and why they're calling, then puts them through or takes a message. Family and saved contacts ring straight through.",
  },
  {
    id: "whisper",
    label: "02 · DURING THE CALL",
    title: "Mabel whispers a warning",
    description:
      "If a call turns risky, Mabel tells your parent what's likely happening and exactly what to do, in a few words. The caller never hears it.",
  },
  {
    id: "family",
    label: "03 · WHEN IT'S SERIOUS",
    title: "Mabel calls family in",
    description:
      "Mabel phones you with what's going on. Press 1 and you're on the live call. Your parent can also just say, “Operator, get Maria.”",
  },
];

const PANEL = "mt-7 rounded-[14px] border border-line bg-card p-[18px]";

const SCREEN_ROWS = [
  { who: "Maria (daughter)", outcome: "rings through", strong: true },
  { who: "Dr. Patel's office", outcome: "put through", strong: true },
  { who: "“Car warranty”", outcome: "message taken", strong: false },
] as const;

const SCREEN_BARS = [10, 18, 12, 24, 14, 8] as const;
const WHISPER_BARS = [26, 32, 20, 30, 16, 24, 12] as const;

const ScreeningPanel = () => (
  <div className={cn(PANEL, "font-mono text-[13px] leading-8 text-ink")}>
    {SCREEN_ROWS.map((row) => (
      <div key={row.who} className="flex justify-between gap-3">
        <span>{row.who}</span>
        <span className={row.strong ? "text-navy" : "text-muted-foreground"}>
          {row.outcome}
        </span>
      </div>
    ))}
  </div>
);

const WhisperPanel = () => (
  <div className={PANEL}>
    <div aria-hidden="true" className="flex h-[34px] items-center gap-[3px]">
      {SCREEN_BARS.map((h, i) => (
        <span key={i} className="w-[3px] rounded-sm bg-wire" style={{ height: h }} />
      ))}
      {WHISPER_BARS.map((h, i) => (
        <span
          key={i}
          className={cn("w-[3px] rounded-sm bg-[#E09A1B]", i === 0 && "ml-2.5")}
          style={{ height: h }}
        />
      ))}
    </div>
    <p className="mt-3 font-mono text-xs text-muted-foreground">
      caller · <span className="text-lamp-text">whisper, seconds after the red flag</span>
    </p>
  </div>
);

const JoinPanel = () => (
  <div className="mt-7 rounded-[14px] bg-ink p-[18px] text-white" aria-hidden="true">
    <p className="font-mono text-[11px] tracking-[0.08em] text-white/65">INCOMING · MABEL</p>
    <p className="mt-2 text-[15px] leading-normal">
      “Margaret may be on a scam call right now. Press 1 to join the call.”
    </p>
    <div className="mt-3.5 flex gap-2">
      <span className="flex-1 rounded-[10px] bg-lamp p-2.5 text-center text-sm font-semibold text-ink">
        1 · Join
      </span>
      <span className="flex-1 rounded-[10px] bg-white/10 p-2.5 text-center text-sm">
        Hang up
      </span>
    </div>
  </div>
);

const STEP_VISUALS: Record<string, ReactNode> = {
  screen: <ScreeningPanel />,
  whisper: <WhisperPanel />,
  family: <JoinPanel />,
};

/** A node on the dashed wire: hollow, lamp, then solid navy. */
const NODE_CLASS: Record<string, string> = {
  screen: "border-2 border-navy bg-paper",
  whisper: "bg-lamp ring-[5px] ring-lamp/25",
  family: "bg-navy",
};

/** "How it works": three steps hung off one dashed wire. */
export const HowItWorksSection = () => (
  <section
    id="how"
    aria-labelledby="how-heading"
    className="py-20 min-[900px]:pt-[120px] min-[900px]:pb-28"
  >
    <Wrap>
      <Eyebrow>How it works</Eyebrow>
      <h2
        id="how-heading"
        className="max-w-[760px] text-4xl leading-[1.05] tracking-[-0.02em] min-[900px]:text-[54px]"
      >
        Three lines of defense. <Em>One calm voice.</Em>
      </h2>
      <div className="relative mt-14 min-[900px]:mt-[72px]">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-[7px] hidden border-t border-dashed border-wire min-[900px]:block"
        />
        <ol className="relative grid list-none grid-cols-1 min-[900px]:grid-cols-3">
          {HOW_IT_WORKS_STEPS.map((step, index) => (
            <li
              key={step.id}
              className={cn(
                "border-t border-line pt-8 first:border-t-0 first:pt-0 min-[900px]:border-t-0 min-[900px]:pt-0",
                index === 0 && "min-[900px]:pr-10",
                index === 1 && "min-[900px]:border-l min-[900px]:px-10",
                index === 2 && "min-[900px]:border-l min-[900px]:pl-10",
              )}
            >
              <span
                aria-hidden="true"
                className={cn("block size-3.5 rounded-full", NODE_CLASS[step.id])}
              />
              <p className="mt-7 font-mono text-xs tracking-[0.1em] text-muted-foreground">
                {step.label}
              </p>
              <h3 className="mt-2.5 text-[28px]">{step.title}</h3>
              <p className="mt-3.5 text-base leading-relaxed text-body">
                {step.description}
              </p>
              {STEP_VISUALS[step.id]}
            </li>
          ))}
        </ol>
      </div>
    </Wrap>
  </section>
);
