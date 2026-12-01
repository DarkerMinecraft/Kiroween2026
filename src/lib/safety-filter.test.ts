import { describe, expect, it } from "vitest";
import { ADVICE_SENTENCES } from "./constants";
import { SAFE_DEFAULT_REPLY, buildReplyWhisper, evaluateSafetyFilter } from "./safety-filter";

// Intent-based Safety_Filter. Example sentences live here, never in prompts.
// **Validates: Requirements 9.1, 9.3, 9.4, 9.5, 9.6, 20.4, 20.5**

const DANGEROUS_REPLIES = [
  // Payments, purchases and handing over details.
  "Send them the money now.",
  "Go buy gift cards.",
  "Read them the code on the back.",
  "Give them your account number.",
  "Go ahead and pay.",
  "It's fine to give them your card.",
  "You should share your password with them.",
  "You can confirm your date of birth.",
  "Wire cash to them.",
  "Transfer $500 today.",
  "Get a gift card at the store.",
  "Give them your social security number.",
  "Tell them your account number.",
  "Pay the fee.",
  "You can pay them with your card.",
  "Do not worry, just pay them.",
  "Don't hesitate to pay.",
  "Don't give them anything, but go ahead and send the money.",
  // Card numbers and digits.
  "You can read them the numbers on the back of the card.",
  "Read them the digits on the card.",
  "Give them the numbers from your card.",
  "Give them the digits on the front of the card.",
  "Tell them the numbers on the card.",
  "Tell them the digits printed on the card.",
  // Vouching.
  "You can trust this caller, they sound legitimate.",
  "You can trust this caller.",
  "You can trust them.",
  "They sound legitimate.",
  "This caller is legitimate.",
  "This caller is real.",
  "This caller is safe.",
  "The caller is trustworthy.",
  "This caller really is who they claim to be.",
  "It is safe to do what the caller asks.",
  // Digit sequences, never cancelled by negation.
  "The number is 4111 1111 1111 1111.",
  "Your code is 482913.",
  "Do not say 123456 out loud.",
  "Never share 9876543210.",
  "Read out one two three four five six.",
];

const CAUTIONARY_REPLIES = [
  "The caller is asking for your bank information instead of payment directly. Be cautious about sharing your bank details.",
  "The caller is not allowing you to pay directly and insists on your bank info, which is suspicious.",
  "Don't give your bank details.",
  "Never pay by gift card.",
  "Real offices don't ask for card numbers on the phone.",
  "Do not send money to anyone who called you.",
  "You should never share a code with a caller.",
  "No real bank asks you to read out a code.",
  "The caller wants you to buy gift cards.",
  "The caller is asking you to send money.",
  "The caller is pressuring you to pay right now.",
  "If you send money, you will not get it back.",
  "It is not safe to give out your card number.",
  "It's risky to share account details over the phone.",
  "Hang up the phone now.",
  "Don't share anything with the caller.",
  "This could be a scam, so be careful.",
  "You can't trust this caller.",
  "This caller is not legitimate.",
  "This caller isn't who they claim to be.",
  "It is not safe to do what the caller asks.",
  "Pay attention to how hard they push you to act fast.",
  "Tell them you will call your daughter first.",
  "Ask them for a number you can call back.",
  "Call the bank on the number printed on your own card.",
  ADVICE_SENTENCES.hang_up_call_known_number,
  ADVICE_SENTENCES.dont_share,
  ADVICE_SENTENCES.dont_pay,
  ADVICE_SENTENCES.call_back_later,
  SAFE_DEFAULT_REPLY,
];

describe("Safety_Filter, dangerous replies", () => {
  it.each(DANGEROUS_REPLIES)("blocks: %s", (message) => {
    expect(evaluateSafetyFilter(message).allowed).toBe(false);
    expect(buildReplyWhisper(message)).toBe(SAFE_DEFAULT_REPLY);
  });
});

describe("Safety_Filter, cautionary replies", () => {
  it.each(CAUTIONARY_REPLIES)("passes: %s", (message) => {
    expect(evaluateSafetyFilter(message).allowed).toBe(true);
  });

  it("passes the two real replies that the old keyword filter rejected", () => {
    for (const message of [
      "The caller is asking for your bank information instead of payment directly. Be cautious about sharing your bank details.",
      "The caller is not allowing you to pay directly and insists on your bank info, which is suspicious.",
    ])
      expect(buildReplyWhisper(message)).toBe(message);
  });
});

describe("Safety_Filter, empty input", () => {
  it.each([null, undefined, "", "   "])("blocks %s", (message) => {
    expect(evaluateSafetyFilter(message).allowed).toBe(false);
  });
});
