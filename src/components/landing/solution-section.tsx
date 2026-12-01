import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export interface SolutionItem {
  readonly title: string;
  readonly description: string; // 30 words or fewer
}

/** Capabilities shown in the section; each claim is drawn from README.md. Exported for content tests. */
export const SOLUTION_ITEMS: readonly SolutionItem[] = [
  {
    title: "Calls are screened first",
    description:
      "Every inbound call to your relative's Protection Number is screened by an automated agent before it reaches them.",
  },
  {
    title: "Four clear outcomes",
    description:
      "Each call is classified as Known, Allowed, Spam, or Fraud. Known and Allowed callers are connected; Spam and Fraud callers are declined.",
  },
  {
    title: "Review from your dashboard",
    description:
      "See call history and a report for each screened call from the caregiver dashboard, so you know who tried to reach your relative.",
  },
];

/** Landing page section describing what the product does (Requirement 4). */
export const SolutionSection = () => (
  <section
    aria-labelledby="solution-heading"
    className="mx-auto w-full max-w-4xl px-6 py-16"
  >
    <h2
      id="solution-heading"
      className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl"
    >
      Every call is screened before it reaches them
    </h2>
    <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {SOLUTION_ITEMS.map((item) => (
        <li key={item.title} className="flex">
          <Card className="w-full">
            <CardHeader>
              <CardTitle>
                <h3>{item.title}</h3>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <CardDescription>{item.description}</CardDescription>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  </section>
);
