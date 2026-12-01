import { STATISTICS } from "@/components/landing/statistics";

/**
 * Landing page problem section. Renders each entry of `STATISTICS` with its
 * source name, period, and an external source link. Keyed by `stat.id`
 * because several entries share a `sourceUrl`.
 */
export const ProblemSection = () => (
  <section
    aria-labelledby="problem-heading"
    className="mx-auto w-full max-w-4xl px-6 py-16"
  >
    <h2
      id="problem-heading"
      className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl"
    >
      Phone scams target seniors every day
    </h2>
    <ul className="mt-8 grid gap-4 sm:grid-cols-2">
      {STATISTICS.map((stat) => (
        <li key={stat.id} className="rounded-lg border p-4">
          <p className="text-3xl font-semibold">{stat.value}</p>
          <p className="mt-1 text-sm text-muted-foreground">{stat.label}</p>
          <p className="mt-3 text-xs text-muted-foreground">
            {stat.source}, {stat.period} —{" "}
            <a
              href={stat.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              Source {stat.source} {stat.period}
              <span aria-hidden="true"> (opens in a new tab)</span>
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </p>
        </li>
      ))}
    </ul>
  </section>
);
