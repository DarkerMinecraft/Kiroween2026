export interface HowItWorksStep {
  readonly title: string;
  readonly description: string; // 25 words or fewer
}

/** Steps from sign-up to protected calls. Exported for content tests. */
export const HOW_IT_WORKS_STEPS: readonly HowItWorksStep[] = [
  {
    title: "Create your Caregiver account",
    description:
      "Sign up with your email in a minute. Your account is the home for everything you manage for your relative.",
  },
  {
    title: "Add your relative and get a Protection Number",
    description:
      "Add your relative as a Senior and receive a dedicated Protection Number that screens their inbound calls.",
  },
  {
    title: "Review screened calls",
    description:
      "Open your dashboard to see call history and reports, and know which calls were connected or declined.",
  },
];

/** Landing page section describing the steps to get started (Requirement 5). */
export const HowItWorksSection = () => (
  <section
    aria-labelledby="how-it-works-heading"
    className="mx-auto w-full max-w-4xl px-6 py-16"
  >
    <h2
      id="how-it-works-heading"
      className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl"
    >
      How it works
    </h2>
    <ol className="mt-8 grid gap-6 sm:grid-cols-3">
      {HOW_IT_WORKS_STEPS.map((step, index) => (
        <li key={step.title} className="flex flex-col gap-2">
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground"
          >
            {index + 1}
          </span>
          <h3 className="text-lg font-semibold">{step.title}</h3>
          <p className="text-sm text-muted-foreground">{step.description}</p>
        </li>
      ))}
    </ol>
  </section>
);
