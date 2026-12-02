import { STATISTICS } from "@/components/landing/statistics";
import { Wrap } from "@/components/landing/primitives";

/**
 * Landing stats band. Renders each entry of `STATISTICS` with its source name,
 * period, and an external source link. Keyed by `stat.id` because several
 * entries share a `sourceUrl`. All figures come from `statistics.ts`.
 */
export const ProblemSection = () => (
  <section aria-labelledby="problem-heading" className="bg-navy py-[72px] text-white">
    <Wrap>
      <h2
        id="problem-heading"
        className="mb-10 font-mono text-xs font-normal tracking-[0.12em] text-white/75 uppercase"
      >
        Reported by people aged 60 and older, 2024
      </h2>
      <ul className="grid list-none grid-cols-1 min-[900px]:grid-cols-3">
        {STATISTICS.map((stat, index) => (
          <li
            key={stat.id}
            className={
              "border-t border-white/15 pt-7 first:border-t-0 first:pt-0 " +
              "min-[900px]:border-t-0 min-[900px]:px-8 min-[900px]:pt-0 " +
              "min-[900px]:first:pl-0 min-[900px]:last:pr-0 " +
              (index > 0 ? "min-[900px]:border-l" : "")
            }
          >
            <p className="font-serif text-[40px] font-medium tracking-[-0.02em] min-[900px]:text-[52px]">
              {stat.value}
            </p>
            <p className="mt-3 text-base leading-normal text-white/85">{stat.label}</p>
            <p className="mt-3.5 font-mono text-xs">
              <a
                href={stat.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center text-lamp hover:underline"
              >
                {stat.source}, {stat.period}
                <span aria-hidden="true"> ↗</span>
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </p>
          </li>
        ))}
      </ul>
    </Wrap>
  </section>
);
