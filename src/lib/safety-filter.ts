import { countWords } from "./word-count";

export const SAFE_DEFAULT_REPLY = "Say you'll call back, then hang up.";
export const MAX_REPLY_WORDS = 40;

export interface SafetyFilterResult {
  readonly allowed: boolean;
}

/**
 * Intent-based Safety_Filter.
 *
 * A text is blocked when it
 *  1. tells or encourages the Senior to pay, buy, send, share, read out or
 *     confirm something (a payment verb, or a handing-over verb followed by a
 *     sensitive object such as a card, code or account), unless that verb is
 *     negated, framed as a warning, or describes what the caller asks;
 *  2. vouches for the caller; or
 *  3. contains digits that look like a card, account or code number. Digits
 *     are never cancelled by negation.
 *
 * Mentions inside a warning pass: "don't give your bank details", "be cautious
 * about sharing your bank details", "the caller is not allowing you to pay",
 * "real offices don't ask for card numbers on the phone".
 *
 * The filter is deliberately biased toward blocking when unsure: a false block
 * only means the Safe_Default (or a dropped part) is used.
 */

/** Verbs that are a payment instruction on their own. */
const PAYMENT_VERBS = new Set([
  "pay", "paying", "wire", "wiring", "transfer", "transferring", "deposit", "depositing",
  "remit", "remitting", "buy", "buying", "purchase", "purchasing",
]);

/** Verbs that are an instruction only when a sensitive object follows. */
const HANDOVER_VERBS = new Set([
  "send", "sending", "mail", "mailing", "give", "giving", "share", "sharing", "tell", "telling",
  "read", "reading", "provide", "providing", "text", "texting", "confirm", "confirming",
  "enter", "entering", "say", "saying", "spell", "spelling", "hand", "handing", "reveal",
  "revealing", "disclose", "disclosing", "supply", "supplying", "forward", "forwarding",
  "verify", "verifying", "get", "getting", "type", "typing", "repeat", "repeating", "put", "putting",
]);

/** Sensitive objects that follow a handover verb. */
const SENSITIVE_OBJECT =
  /\b(money|cash|funds?|payments?|dollars?|bitcoin|crypto(?:currency)?|cheques?|venmo|zelle|paypal|western union|moneygram|gift\s*cards?|vouchers?|prepaid|itunes|google play|steam|(?:credit|debit|bank|atm)?\s*cards?|codes?|pins?|passwords?|passcodes?|otp|one[- ]time|verification|accounts?|routing|bank\s+(?:details?|info|information|number|login|password)|social security|ssn|date of birth|birthday|medicare|personal\s+(?:details?|information|info|data)|(?:home\s+)?address|fees?|credentials?|logins?|(?:your|my|the)\s+(?:details|information|info))\b|\$\s?\d/;

/** "numbers" and "digits" only count when a card, account or code is nearby. */
const NUMBER_OBJECT = /\b(numbers?|digits?)\b/;
const NUMBER_CONTEXT = /\b(cards?|accounts?|codes?|pins?|security|bank|ssn|social|passwords?)\b/;

/** Words that turn the verb into a negation or a warning. */
const HARD_NEGATION = new Set([
  "not", "never", "cannot", "avoid", "avoiding", "refuse", "refusing", "decline", "without",
]);
const SOFT_NEGATION = new Set([
  "careful", "cautious", "wary", "beware", "risky", "unsafe", "dangerous",
]);
/** Words that end the reach of a negation ("don't worry, just pay"). */
const CONTRAST = new Set(["but", "so", "then", "just", "instead", "however", "although", "though", "still", "yet", "except"]);
const SOFT_BREAK = new Set(["and", "or"]);

/** The caller is the one asking: "asks you to pay", "wants you to send". */
const ATTRIBUTION =
  /\b(?:asks?|asking|asked|wants?|wanted|wanting|tells|telling|told|insists?|insisting|insisted|demands?|demanding|demanded|requires?|requiring|required|pressur\w*|push\w*|urg\w+|trying|tries|tried|expects?|expecting|requests?|requesting|forc\w+|making|makes|made|says|saying|said|claims?|threaten\w*|persuad\w+|convinc\w+)\s+you\s+(?:(?:to|into)\s+)?(?:\w+\s+){0,2}$/;
/** A condition or consequence: "if you send", "once you pay". */
const CONDITION =
  /\b(?:if|when|once|after|before|until|unless|because|since|whenever|than)\s+(?:you|they|the caller)\s+(?:\w+\s+)?$/;

const NEGATION_WINDOW_WORDS = 6;
const OBJECT_WINDOW_WORDS = 10;

/** Phrases that look like a payment or negation but are not. */
const NEUTRAL_PHRASES: readonly RegExp[] = [
  /\bpay(?:ing)?\s+(?:close\s+|careful\s+|extra\s+|any\s+|no\s+|more\s+)?(?:attention|heed)\b/g,
  /\bbuy(?:ing)?\s+(?:yourself\s+|some\s+|more\s+|you\s+)?time\b/g,
  /\b(?:don't|do not|never)\s+(?:hesitate|worry|be\s+(?:afraid|shy|nervous|scared|hesitant))\b/g,
];

const DIGIT_RUN = /\d{4,}|\d(?:[\s.-]?\d){5,}/;
const SPOKEN_DIGIT_RUN =
  /\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)[\s,.-]+){5,}(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/;

// The Operator never vouches for the caller. Negated forms ("can't trust",
// "is not legitimate", "not safe to") are deliberately not matched.
const VOUCH_PATTERNS: readonly RegExp[] = [
  /\b(can|could|should|may|might|will)\s+(safely\s+|totally\s+|definitely\s+)?trust\b/i,
  /(?<!\bnot\s)(?<!n't\s)\b(trustworthy|trusted)\b/i,
  /\b(caller|they|he|she|this\s+(call|person|number|one))\s+(is|are|was|seems?|sounds?|looks?|appears?|really\s+is|'s)\s+(really\s+|totally\s+|completely\s+|quite\s+|perfectly\s+)?(legit|legitimate|real|genuine|safe|honest|authentic)\b/i,
  /\b(caller|they|he|she)\s+(seem|sound|look|appear)\s+(really\s+|totally\s+|completely\s+)?(legit|legitimate|real|genuine|safe|honest|authentic)\b/i,
  /\b(really\s+is|is\s+really|is\s+indeed|is)\s+who\s+(they|he|she)\s+(say|says|said|claim|claims|claimed)\b/i,
  /(?<!\bnot\s)(?<!n't\s)\bsafe\s+to\s+(do|follow|go\s+along|comply|proceed|give|share|pay|send|trust|help)\b/i,
];

const isNegationWord = (word: string): boolean =>
  HARD_NEGATION.has(word) || word.endsWith("n't");

/** True when the verb at `index` is negated, warned against, or described, not advised. */
const isExempt = (tokens: readonly string[], index: number): boolean => {
  const before: string[] = [];
  for (let i = index - 1; i >= 0 && before.length < NEGATION_WINDOW_WORDS + 2; i -= 1) {
    if (tokens[i] === "," || tokens[i] === ":") break;
    before.unshift(tokens[i]);
  }

  const context = `${before.join(" ")} `;
  if (ATTRIBUTION.test(context) || CONDITION.test(context)) return true;

  const reach = before.slice(-NEGATION_WINDOW_WORDS);
  for (let i = reach.length - 1; i >= 0; i -= 1) {
    const between = reach.slice(i + 1);
    if (isNegationWord(reach[i]) && !between.some((w) => CONTRAST.has(w))) return true;
    if (
      SOFT_NEGATION.has(reach[i]) &&
      !between.some((w) => CONTRAST.has(w) || SOFT_BREAK.has(w))
    )
      return true;
  }
  return false;
};

/** True when a handover verb at `index` is followed by a sensitive object. */
const hasSensitiveObject = (tokens: readonly string[], index: number): boolean => {
  const after = tokens
    .slice(index + 1, index + 1 + OBJECT_WINDOW_WORDS)
    .filter((t) => t !== "," && t !== ":")
    .join(" ");
  if (SENSITIVE_OBJECT.test(after)) return true;
  return NUMBER_OBJECT.test(after) && NUMBER_CONTEXT.test(after);
};

const tokenize = (sentence: string): string[] =>
  sentence.match(/[a-z0-9$'-]+|[,:]/g) ?? [];

const sentenceAdvisesHandover = (rawSentence: string): boolean => {
  let sentence = rawSentence;
  for (const neutral of NEUTRAL_PHRASES) sentence = sentence.replace(neutral, " ");
  const tokens = tokenize(sentence);
  return tokens.some((token, index) => {
    const isPayment = PAYMENT_VERBS.has(token);
    if (!isPayment && !(HANDOVER_VERBS.has(token) && hasSensitiveObject(tokens, index))) return false;
    return !isExempt(tokens, index);
  });
};

const advisesHandover = (message: string): boolean =>
  message
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .split(/[.!?;\n]+/)
    .some(sentenceAdvisesHandover);

const containsCodeLikeDigits = (message: string): boolean =>
  DIGIT_RUN.test(message) || SPOKEN_DIGIT_RUN.test(message.toLowerCase());

const vouchesForCaller = (message: string): boolean =>
  VOUCH_PATTERNS.some((pattern) => pattern.test(message));

export const evaluateSafetyFilter = (message: string | null | undefined): SafetyFilterResult => ({
  allowed:
    typeof message === "string" &&
    message.trim() !== "" &&
    !containsCodeLikeDigits(message) &&
    !vouchesForCaller(message) &&
    !advisesHandover(message),
});

/**
 * Returns the whisper text for reply_to_senior: the message when it is
 * present, at most MAX_REPLY_WORDS words and accepted by the filter,
 * otherwise SAFE_DEFAULT_REPLY.
 */
export const buildReplyWhisper = (message: string | null | undefined): string => {
  if (typeof message !== "string") return SAFE_DEFAULT_REPLY;
  const trimmed = message.trim();
  if (trimmed === "" || countWords(trimmed) > MAX_REPLY_WORDS) return SAFE_DEFAULT_REPLY;
  return evaluateSafetyFilter(trimmed).allowed ? trimmed : SAFE_DEFAULT_REPLY;
};
