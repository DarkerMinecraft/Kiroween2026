"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { SCENARIOS } from "@/components/landing/scenarios";
import { cn } from "@/lib/utils";

const MONO_LABEL = "font-mono text-[11px] tracking-[0.08em] text-muted-foreground";

/**
 * Scenario picker for "What Mabel hears". A tablist on the left chooses a
 * call; the panel on the right shows what the caller says, Mabel's whisper
 * and the scam breakdown. Arrow keys, Home and End move between tabs. `intro`
 * is server-rendered heading content shown above the tabs.
 */
export const ScenarioPicker = ({ intro }: { readonly intro: ReactNode }) => {
  const [selected, setSelected] = useState(0);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = SCENARIOS[selected];

  const select = (index: number) => {
    setSelected(index);
    tabRefs.current[index]?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = SCENARIOS.length - 1;
    const keyToIndex: Record<string, number> = {
      ArrowDown: selected === last ? 0 : selected + 1,
      ArrowRight: selected === last ? 0 : selected + 1,
      ArrowUp: selected === 0 ? last : selected - 1,
      ArrowLeft: selected === 0 ? last : selected - 1,
      Home: 0,
      End: last,
    };
    const next = keyToIndex[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(next);
  };

  return (
    <div className="grid items-start gap-10 min-[900px]:grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)] min-[900px]:gap-16">
      <div>
        {intro}
      <div
        role="tablist"
        aria-label="Example scam calls"
        aria-orientation="vertical"
        className="mt-9 flex flex-col gap-2"
      >
        {SCENARIOS.map((scenario, index) => {
          const isSelected = index === selected;
          return (
            <button
              key={scenario.id}
              ref={(node) => {
                tabRefs.current[index] = node;
              }}
              type="button"
              role="tab"
              id={`scenario-tab-${scenario.id}`}
              aria-selected={isSelected}
              aria-controls="scenario-panel"
              tabIndex={isSelected ? 0 : -1}
              onClick={() => setSelected(index)}
              onKeyDown={onKeyDown}
              className={cn(
                "flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border px-[18px] py-3.5 text-left text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy",
                isSelected
                  ? "border-ink bg-ink font-semibold text-white"
                  : "border-wire bg-card font-medium text-ink hover:bg-paper",
              )}
            >
              <span>{scenario.name}</span>
              <span
                className={cn(
                  "shrink-0 font-mono text-xs",
                  isSelected ? "text-lamp" : "text-muted-foreground",
                )}
              >
                {scenario.tag}
              </span>
            </button>
          );
        })}
      </div>
      </div>

      <div
        role="tabpanel"
        id="scenario-panel"
        aria-labelledby={`scenario-tab-${current.id}`}
        tabIndex={0}
        className="rounded-[20px] border border-line bg-card p-6 min-[900px]:p-9"
      >
        <p className={MONO_LABEL}>THE CALLER SAYS</p>
        <p className="mt-3 font-serif text-2xl leading-[1.4] text-body">
          “{current.caller}”
        </p>
        <div aria-hidden="true" className="my-8 flex items-center gap-3">
          <span className="flex-1 border-t border-dashed border-wire" />
          <span className="font-mono text-[11px] tracking-[0.1em] text-lamp-text">
            MABEL WHISPERS
          </span>
          <span className="flex-1 border-t border-dashed border-wire" />
        </div>
        <div className="rounded-2xl bg-lamp px-6 py-6 min-[900px]:px-7">
          <p className="font-serif text-[22px] leading-[1.35] text-ink min-[900px]:text-[26px]">
            “Operator here. {current.whisper}”
          </p>
        </div>
        <dl className="mt-6 grid grid-cols-1 gap-4 min-[900px]:grid-cols-3 min-[900px]:gap-3">
          <div>
            <dt className={MONO_LABEL}>THE SCAM</dt>
            <dd className="mt-1.5 text-sm leading-[1.45]">{current.scheme}</dd>
          </div>
          <div>
            <dt className={MONO_LABEL}>THE TELL</dt>
            <dd className="mt-1.5 text-sm leading-[1.45]">{current.tell}</dd>
          </div>
          <div>
            <dt className={MONO_LABEL}>WHAT TO DO</dt>
            <dd className="mt-1.5 text-sm leading-[1.45]">{current.advice}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
};
