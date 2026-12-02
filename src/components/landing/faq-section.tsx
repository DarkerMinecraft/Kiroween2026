import { Eyebrow, Wrap } from "@/components/landing/primitives";

export interface FaqItem {
  readonly question: string;
  readonly answer: string;
}

export const FAQ_ITEMS: readonly FaqItem[] = [
  {
    question: "Can the caller hear Mabel's warnings?",
    answer:
      "No. Whispers play only on your parent's side of the call. The caller keeps talking and never knows Mabel is there.",
  },
  {
    question: "Will Mabel block the doctor?",
    answer:
      "Save the office as a contact and it rings straight through. Otherwise Mabel screens the call, then puts it through or takes a message you can read in your dashboard.",
  },
  {
    question: "What does my parent hear when a call comes in?",
    answer:
      "Saved contacts ring as normal. For a screened call, they pick up and hear, “Operator here. Connecting a screened call.”",
  },
  {
    question: "Can my parent ask for help mid-call?",
    answer:
      "Yes. They say, “Operator, get Maria,” and Mabel calls Maria. Maria presses 1 to join the live call.",
  },
];

/** FAQ as native disclosure elements: keyboard and screen-reader friendly with no client JS. */
export const FaqSection = () => (
  <section
    id="faq"
    aria-labelledby="faq-heading"
    className="border-t border-line bg-card py-20 min-[900px]:py-28"
  >
    <Wrap className="grid gap-10 min-[900px]:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] min-[900px]:gap-16">
      <div>
        <Eyebrow>Questions</Eyebrow>
        <h2
          id="faq-heading"
          className="text-4xl leading-[1.06] tracking-[-0.02em] min-[900px]:text-5xl"
        >
          What families ask first.
        </h2>
      </div>
      <div className="border-t border-line">
        {FAQ_ITEMS.map((item, index) => (
          <details
            key={item.question}
            open={index === 0}
            className="group border-b border-line py-6"
          >
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 font-serif text-[20px] min-[900px]:text-[22px] [&::-webkit-details-marker]:hidden">
              {item.question}
              <span
                aria-hidden="true"
                className="font-sans text-[26px] text-navy transition-transform group-open:rotate-45"
              >
                +
              </span>
            </summary>
            <p className="mt-3.5 max-w-[600px] text-base leading-relaxed text-body">
              {item.answer}
            </p>
          </details>
        ))}
      </div>
    </Wrap>
  </section>
);
