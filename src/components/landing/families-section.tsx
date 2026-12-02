import { Em, Eyebrow, Wrap } from "@/components/landing/primitives";
import { cn } from "@/lib/utils";

type Outcome = "scam" | "message" | "through";

interface CallRow {
  readonly time: string;
  readonly caller: string;
  /** Masked to the last 4 digits, or a description for saved contacts. */
  readonly detail: string;
  readonly outcome: Outcome;
  readonly outcomeLabel: string;
  readonly note: string;
}

const CALL_ROWS: readonly CallRow[] = [
  {
    time: "2:14 PM",
    caller: "Unknown caller",
    detail: "(202) ••• 0199",
    outcome: "scam",
    outcomeLabel: "Scam warning · 90",
    note: "Asked for bail money by wire. Mabel whispered at 2:15, Maria joined at 2:16.",
  },
  {
    time: "11:02 AM",
    caller: "Dr. Patel's office",
    detail: "(415) ••• 3381",
    outcome: "message",
    outcomeLabel: "Message taken",
    note: "“Reminder: Thursday 10 AM check-up. Call back to confirm.”",
  },
  {
    time: "9:40 AM",
    caller: "Maria",
    detail: "Saved contact",
    outcome: "through",
    outcomeLabel: "Rang through",
    note: "Saved contacts skip screening.",
  },
];

const BADGE_CLASS: Record<Outcome, string> = {
  scam: "bg-alert text-white font-semibold",
  message: "border border-wire text-ink",
  through: "bg-[#E3EBF5] text-navy font-semibold",
};

const PROMISES = [
  {
    title: "No app.",
    body: "Nothing to install, update, or remember. Your parent just answers the phone.",
  },
  {
    title: "No new phone.",
    body: "Mabel works with the landline or cell they already know how to use.",
  },
  {
    title: "No lockout.",
    body: "Family and saved contacts always ring straight through. Strangers get screened, not silenced.",
  },
] as const;

const HEAD = "px-6 py-4 text-left font-mono text-[11px] font-normal tracking-[0.08em] text-muted-foreground";

/** "For families": a call-log preview and three promises. */
export const FamiliesSection = () => (
  <section id="families" aria-labelledby="families-heading" className="py-20 min-[900px]:py-[120px]">
    <Wrap>
      <div className="flex flex-wrap items-end justify-between gap-8">
        <div>
          <Eyebrow>For families</Eyebrow>
          <h2
            id="families-heading"
            className="max-w-[680px] text-4xl leading-[1.05] tracking-[-0.02em] min-[900px]:text-[54px]"
          >
            Know who called. <Em>Know what Mabel did.</Em>
          </h2>
        </div>
        <p className="max-w-[380px] text-[17px] leading-relaxed text-body">
          Every call lands in your dashboard with the outcome, any message left, and
          the exact moments Mabel stepped in.
        </p>
      </div>

      <div className="mt-14 overflow-hidden rounded-[20px] border border-line bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
          <span className="font-serif text-xl">Margaret&apos;s line</span>
          <span className="flex items-center gap-2 font-mono text-xs text-navy">
            <span aria-hidden="true" className="size-2 rounded-full bg-ok" />
            Protected · line active
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse">
            <caption className="sr-only">Example call log for Margaret&apos;s line</caption>
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className={cn(HEAD, "w-[130px]")}>TIME</th>
                <th scope="col" className={HEAD}>CALLER</th>
                <th scope="col" className={HEAD}>OUTCOME</th>
                <th scope="col" className={HEAD}>WHAT HAPPENED</th>
              </tr>
            </thead>
            <tbody>
              {CALL_ROWS.map((row) => (
                <tr
                  key={row.time}
                  className={cn(
                    "border-b border-line align-top last:border-b-0",
                    row.outcome === "scam" && "bg-alert/5",
                  )}
                >
                  <td className="px-6 py-5 font-mono text-[13px] text-muted-foreground">
                    {row.time}
                  </td>
                  <td className="px-6 py-5">
                    <span className="block font-semibold">{row.caller}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {row.detail}
                    </span>
                  </td>
                  <td className="px-6 py-5">
                    <span
                      className={cn(
                        "inline-block rounded-full px-2.5 py-[5px] text-[13px]",
                        BADGE_CLASS[row.outcome],
                      )}
                    >
                      {row.outcomeLabel}
                    </span>
                  </td>
                  <td className="px-6 py-5 text-sm leading-normal text-body">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ul className="mt-16 grid list-none grid-cols-1 border-t border-ink pt-14 min-[900px]:grid-cols-3">
        {PROMISES.map((promise, index) => (
          <li
            key={promise.title}
            className={cn(
              "border-t border-line pt-8 first:border-t-0 first:pt-0 min-[900px]:border-t-0 min-[900px]:pt-0",
              index === 0 && "min-[900px]:pr-10",
              index === 1 && "min-[900px]:border-l min-[900px]:px-10",
              index === 2 && "min-[900px]:border-l min-[900px]:pl-10",
            )}
          >
            <h3 className="text-[30px]">{promise.title}</h3>
            <p className="mt-3 text-base leading-relaxed text-body">{promise.body}</p>
          </li>
        ))}
      </ul>
    </Wrap>
  </section>
);
