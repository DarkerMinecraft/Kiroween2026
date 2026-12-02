import { Em, Eyebrow, Wrap } from "@/components/landing/primitives";
import { ScenarioPicker } from "@/components/landing/scenario-picker";

/**
 * "What Mabel hears": heading copy rendered on the server, with the
 * interactive scenario picker (a client component) beside it.
 */
export const SolutionSection = () => (
  <section
    id="hears"
    aria-labelledby="hears-heading"
    className="border-y border-line bg-sand py-20 min-[900px]:py-28"
  >
    <Wrap>
      <ScenarioPicker
        intro={
          <>
            <Eyebrow>What Mabel hears</Eyebrow>
            <h2
              id="hears-heading"
              className="text-4xl leading-[1.06] tracking-[-0.02em] min-[900px]:text-5xl"
            >
              Not a beep. <Em>Real advice</Em>, in plain words.
            </h2>
            <p className="mt-5 max-w-[440px] text-[17px] leading-relaxed text-body">
              Each whisper says what the scam is, why it&apos;s a scam, and the one
              thing to do next. Pick a call to hear what Mabel would say.
            </p>
          </>
        }
      />
    </Wrap>
  </section>
);
