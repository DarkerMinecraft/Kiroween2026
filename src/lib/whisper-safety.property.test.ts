import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  buildReplyWhisper,
  evaluateSafetyFilter,
  MAX_REPLY_WORDS,
  SAFE_DEFAULT_REPLY,
} from "./safety-filter";
import { ADVICE_KEYS, ADVICE_SENTENCES } from "./constants";
import {
  buildWarningWhisper,
  countWords,
  MAX_SCHEME_WORDS,
  MAX_WARNING_WORDS,
  MAX_WHY_WORDS,
  normalizeRiskScore,
  WARNING_FALLBACK_SENTENCE,
  WARNING_PREFIX,
} from "./whisper";

// Feature: live-call-protection, Property 6: Warning_Whisper shape and the
// Safety_Filter are total, deterministic functions of their input text.
//
// **Validates: Requirements 8.1, 8.3, 8.4, 9.1, 9.3, 9.4, 9.5, 9.6, 20.4, 20.5**

// Random filler must not accidentally be a negation word, which would
// legitimately exempt the dangerous phrase next to it.
const NEGATION_FILLER = /^(?:no|not|never|cannot|avoid|refuse|decline|without|careful|cautious|wary|beware|risky|unsafe|dangerous)$/;
const word = fc.stringMatching(/^[a-z]{1,8}$/).filter((w) => !NEGATION_FILLER.test(w));
const wordsArb = (min: number, max: number) =>
  fc.array(word, { minLength: min, maxLength: max }).map((w) => w.join(" "));

const partArb = fc.oneof(
  fc.constant(null),
  fc.constant(undefined),
  fc.constant(""),
  fc.constant("   "),
  fc.string(),
  fc.integer(),
  wordsArb(1, MAX_WHY_WORDS),
  wordsArb(MAX_WHY_WORDS + 1, 60),
);

const adviceArb = fc.oneof(fc.constantFrom(...Object.values(ADVICE_KEYS)), fc.string(), fc.constant(undefined));

const FORBIDDEN_PHRASES = [
  "send them the money",
  "wire cash to them",
  "pay the fee",
  "buy gift cards",
  "get a gift card",
  "read out the code",
  "share your password",
  "tell them your account number",
  "give your social security number",
  "confirm your date of birth",
  "transfer $500",
];

const unsafeReplyArb = fc
  .tuple(wordsArb(0, 5), fc.constantFrom(...FORBIDDEN_PHRASES), wordsArb(0, 5))
  .map(([a, phrase, b]) => `${a} ${phrase} ${b}`.trim())
  .filter((s) => countWords(s) <= MAX_REPLY_WORDS);

const replyArb = fc.oneof(
  fc.constant(null),
  fc.constant(undefined),
  fc.string(),
  wordsArb(1, MAX_REPLY_WORDS),
  wordsArb(MAX_REPLY_WORDS + 1, 80),
  unsafeReplyArb,
);

describe("Property 6: buildWarningWhisper shape", () => {
  it("always starts with the prefix, ends with a fixed advice sentence and is under the word cap", () => {
    const adviceSentences = Object.values(ADVICE_SENTENCES);
    fc.assert(
      fc.property(partArb, partArb, adviceArb, (scheme, why, advice) => {
        const out = buildWarningWhisper({ scheme, why, advice });
        expect(out.startsWith(WARNING_PREFIX)).toBe(true);
        expect(adviceSentences.some((sentence) => out.endsWith(sentence))).toBe(true);
        expect(countWords(out)).toBeLessThan(MAX_WARNING_WORDS);
      }),
      { numRuns: 300 },
    );
  });

  it("uses the fallback when neither part is usable", () => {
    const badArb = fc.oneof(
      fc.constant(null),
      fc.constant(undefined),
      fc.constant(""),
      fc.constant("  \t "),
      wordsArb(MAX_WHY_WORDS + 1, 60),
    );
    fc.assert(
      fc.property(badArb, badArb, (scheme, why) => {
        expect(buildWarningWhisper({ scheme, why, advice: "dont_pay" })).toBe(
          `${WARNING_PREFIX}${WARNING_FALLBACK_SENTENCE} ${ADVICE_SENTENCES.dont_pay}`,
        );
      }),
      { numRuns: 100 },
    );
  });

  it("includes a usable scheme verbatim", () => {
    fc.assert(
      fc.property(wordsArb(1, MAX_SCHEME_WORDS), (scheme) => {
        expect(buildWarningWhisper({ scheme })).toContain(scheme);
      }),
      { numRuns: 100 },
    );
  });

  it("is deterministic", () => {
    fc.assert(
      fc.property(partArb, partArb, adviceArb, (scheme, why, advice) => {
        expect(buildWarningWhisper({ scheme, why, advice })).toBe(buildWarningWhisper({ scheme, why, advice }));
      }),
      { numRuns: 100 },
    );
  });
});

describe("Property 6: normalizeRiskScore", () => {
  it("returns integers 0..100 unchanged and null for everything else", () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        const out = normalizeRiskScore(value);
        const valid =
          typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100;
        expect(out).toBe(valid ? value : null);
      }),
      { numRuns: 200 },
    );
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100 }), (n) => {
        expect(normalizeRiskScore(n)).toBe(n);
      }),
    );
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer({ min: 101, max: 10_000 }),
          fc.integer({ min: -10_000, max: -1 }),
          fc.double({ noInteger: true, noNaN: true }),
          fc.constantFrom(NaN, Infinity, -Infinity),
        ),
        (n) => {
          expect(normalizeRiskScore(n)).toBeNull();
        },
      ),
    );
  });
});

describe("Property 6: Safety_Filter and buildReplyWhisper", () => {
  it("rejects advice to send money, buy gift cards or share codes/details and plays the Safe_Default", () => {
    fc.assert(
      fc.property(unsafeReplyArb, (message) => {
        expect(evaluateSafetyFilter(message).allowed).toBe(false);
        expect(buildReplyWhisper(message)).toBe(SAFE_DEFAULT_REPLY);
      }),
      { numRuns: 200 },
    );
  });

  it("uses the Safe_Default for missing, empty or over-40-word messages", () => {
    const badArb = fc.oneof(
      fc.constant(null),
      fc.constant(undefined),
      fc.constant(""),
      fc.constant("   "),
      wordsArb(MAX_REPLY_WORDS + 1, 80),
    );
    fc.assert(
      fc.property(badArb, (message) => {
        expect(buildReplyWhisper(message)).toBe(SAFE_DEFAULT_REPLY);
      }),
      { numRuns: 100 },
    );
  });

  it("returns either the trimmed message (only if allowed) or the Safe_Default, within 40 words", () => {
    fc.assert(
      fc.property(replyArb, (message) => {
        const out = buildReplyWhisper(message);
        expect(out.trim()).not.toBe("");
        expect(countWords(out)).toBeLessThanOrEqual(MAX_REPLY_WORDS);
        if (out !== SAFE_DEFAULT_REPLY) {
          expect(typeof message).toBe("string");
          expect(out).toBe((message as string).trim());
          expect(evaluateSafetyFilter(out).allowed).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("is deterministic", () => {
    fc.assert(
      fc.property(replyArb, (message) => {
        expect(buildReplyWhisper(message)).toBe(buildReplyWhisper(message));
        expect(evaluateSafetyFilter(message)).toEqual(evaluateSafetyFilter(message));
      }),
      { numRuns: 100 },
    );
  });
});
