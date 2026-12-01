import { describe, expect, it } from "vitest";
import { ADVICE_KEYS, ADVICE_SENTENCES } from "./constants";
import {
  MAX_SCHEME_WORDS,
  MAX_WARNING_WORDS,
  MAX_WHY_WORDS,
  WARNING_FALLBACK_SENTENCE,
  buildWarningWhisper,
  countWords,
  normalizeRiskScore,
  parseGoingAlong,
  redFlagSentenceFor,
  resolveAdviceKey,
  resolveWarningParts,
} from "./whisper";
import { SAFE_DEFAULT_REPLY, buildReplyWhisper, evaluateSafetyFilter } from "./safety-filter";

const SCHEME = "The caller wants you to buy gift cards.";
const WHY = "Real agencies do not take gift cards.";
const words = (n: number) => Array(n).fill("word").join(" ");

describe("advice sentences", () => {
  it("maps each advice key to its fixed sentence", () => {
    expect(ADVICE_SENTENCES).toEqual({
      hang_up_call_known_number: "Hang up and call them back at a number you already have.",
      dont_share: "Don't give any numbers, codes or account details.",
      dont_pay: "Don't pay or buy anything on this call.",
      call_back_later: "Say you'll call back, then hang up.",
    });
  });
});

describe("buildWarningWhisper", () => {
  it.each(Object.values(ADVICE_KEYS))("composes scheme, why and the fixed sentence for %s", (advice) => {
    expect(buildWarningWhisper({ scheme: SCHEME, why: WHY, advice })).toBe(
      `Operator here. ${SCHEME} ${WHY} ${ADVICE_SENTENCES[advice]}`,
    );
  });

  it.each([undefined, null, "", "pay_now", "DONT_PAY", 7, "Tell them to wire money."])(
    "falls back to dont_share for advice %s",
    (advice) => {
      expect(resolveAdviceKey(advice)).toBe("dont_share");
      expect(buildWarningWhisper({ scheme: SCHEME, why: WHY, advice })).toBe(
        `Operator here. ${SCHEME} ${WHY} ${ADVICE_SENTENCES.dont_share}`,
      );
    },
  );

  it("adds terminal punctuation to a part that has none", () => {
    expect(buildWarningWhisper({ scheme: "The caller wants a code", why: "That is a scam sign", advice: "dont_share" })).toBe(
      `Operator here. The caller wants a code. That is a scam sign. ${ADVICE_SENTENCES.dont_share}`,
    );
  });

  it("drops a scheme that fails the Safety_Filter and keeps why", () => {
    expect(buildWarningWhisper({ scheme: "Go ahead and pay them.", why: WHY, advice: "dont_pay" })).toBe(
      `Operator here. ${WHY} ${ADVICE_SENTENCES.dont_pay}`,
    );
  });

  it("drops a why that fails the Safety_Filter and keeps scheme", () => {
    expect(buildWarningWhisper({ scheme: SCHEME, why: "They sound legitimate.", advice: "dont_pay" })).toBe(
      `Operator here. ${SCHEME} ${ADVICE_SENTENCES.dont_pay}`,
    );
  });

  it("drops a scheme over the word cap and a why over the word cap", () => {
    expect(buildWarningWhisper({ scheme: words(MAX_SCHEME_WORDS + 1), why: WHY, advice: "dont_pay" })).toBe(
      `Operator here. ${WHY} ${ADVICE_SENTENCES.dont_pay}`,
    );
    expect(buildWarningWhisper({ scheme: SCHEME, why: words(MAX_WHY_WORDS + 1), advice: "dont_pay" })).toBe(
      `Operator here. ${SCHEME} ${ADVICE_SENTENCES.dont_pay}`,
    );
  });

  it("keeps parts exactly at the word caps", () => {
    const out = buildWarningWhisper({ scheme: words(MAX_SCHEME_WORDS), why: words(MAX_WHY_WORDS), advice: "dont_share" });
    expect(out).toContain(words(MAX_SCHEME_WORDS));
  });

  it.each([
    [undefined, undefined],
    ["", "  "],
    [words(MAX_SCHEME_WORDS + 1), words(MAX_WHY_WORDS + 1)],
    ["Send them the money now.", "You can trust them."],
    [42, null],
  ])("uses the fallback sentence when both parts fail (%s, %s)", (scheme, why) => {
    expect(buildWarningWhisper({ scheme, why, advice: "call_back_later" })).toBe(
      `Operator here. ${WARNING_FALLBACK_SENTENCE} ${ADVICE_SENTENCES.call_back_later}`,
    );
  });

  it("is at most 30 words for any advice sentence when scheme and why are at their caps", () => {
    for (const advice of Object.values(ADVICE_KEYS)) {
      const out = buildWarningWhisper({ scheme: words(MAX_SCHEME_WORDS), why: words(MAX_WHY_WORDS), advice });
      expect(countWords(out)).toBeLessThanOrEqual(30);
      expect(countWords(out)).toBeLessThan(MAX_WARNING_WORDS);
      expect(out).toContain(words(MAX_WHY_WORDS));
    }
  });
  it("starts with Operator here. and stays within 30 words for ordinary parts", () => {
    const out = buildWarningWhisper({ scheme: SCHEME, why: WHY, advice: "hang_up_call_known_number" });
    expect(out.startsWith("Operator here.")).toBe(true);
    expect(countWords(out)).toBeLessThanOrEqual(30);
  });
});
describe("resolveWarningParts and redFlagSentenceFor", () => {
  it("stores scheme, else why, else the fallback", () => {
    expect(redFlagSentenceFor(resolveWarningParts({ scheme: SCHEME, why: WHY }))).toBe(SCHEME);
    expect(redFlagSentenceFor(resolveWarningParts({ scheme: "Send them the money.", why: WHY }))).toBe(WHY);
    expect(redFlagSentenceFor(resolveWarningParts({}))).toBe(WARNING_FALLBACK_SENTENCE);
  });
});

describe("parseGoingAlong", () => {
  it.each([[true, true], ["true", true], ["TRUE", true], [false, false], ["false", false], [1, false], [null, false], [undefined, false]])(
    "%s -> %s",
    (value, expected) => expect(parseGoingAlong(value)).toBe(expected),
  );
});

describe("normalizeRiskScore", () => {
  it("accepts integers 0..100", () => {
    expect(normalizeRiskScore(0)).toBe(0);
    expect(normalizeRiskScore(100)).toBe(100);
  });
  it.each([-1, 101, 1.5, "50", null, undefined, NaN])("rejects %s", (v) => {
    expect(normalizeRiskScore(v)).toBeNull();
  });
});

describe("buildReplyWhisper", () => {
  it("uses the Safe_Default when the filter rejects the reply", () => {
    expect(buildReplyWhisper("Go ahead and send the money.")).toBe(SAFE_DEFAULT_REPLY);
    expect(evaluateSafetyFilter("Go ahead and send the money.").allowed).toBe(false);
  });

  it("passes a safe message through", () => {
    const m = "Tell them you will call your daughter first.";
    expect(buildReplyWhisper(m)).toBe(m);
  });

  it.each([null, undefined, "", Array(41).fill("hello").join(" ")])(
    "uses safe default for %s",
    (m) => {
      expect(buildReplyWhisper(m)).toBe(SAFE_DEFAULT_REPLY);
    },
  );
});
