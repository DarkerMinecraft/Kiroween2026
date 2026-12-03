/**
 * Application-level const value maps.
 *
 * Role and status values are persisted as plain `String` columns and
 * constrained in application code by these maps rather than Prisma/TS enums
 * (workspace rule: avoid enums). Each map is paired with a derived union type
 * so values flowing through the app stay narrowed to the allowed literals.
 */

/** User roles. One profile row per account determines the effective role. */
export const ROLES = {
  caregiver: "caregiver",
  senior: "senior",
  partner: "partner",
} as const;

/** Risk categories produced by call screening. */
export const RISK_CATEGORIES = {
  known: "Known",
  allowed: "Allowed",
  spam: "Spam",
  fraud: "Fraud",
} as const;

/** Final disposition recorded for a call. */
export const CALL_DISPOSITIONS = {
  connected: "connected",
  declined: "declined",
  notForwarded: "not_forwarded",
  unscreened: "unscreened",
  recordingFailure: "recording_failure",
} as const;

/** Lifecycle states of a Protection_Number provisioning request. */
export const PROVISIONING_STATES = {
  none: "none",
  provisioning: "provisioning",
  active: "active",
  releasing: "releasing",
  failed: "failed",
} as const;

/** A `provisioning` row older than this many milliseconds is treated as failed and retryable. */
export const PROVISIONING_STALE_MS = 5 * 60 * 1000;

/**
 * True only when more than {@link PROVISIONING_STALE_MS} has elapsed between
 * `updatedAt` and `now`. Exactly 5 minutes is not stale.
 */
export const isProvisioningStale = (updatedAt: Date, now: Date = new Date()): boolean =>
  now.getTime() - updatedAt.getTime() > PROVISIONING_STALE_MS;

/** Subscription states mapped from the billing provider's status. */
export const SUBSCRIPTION_STATES = {
  active: "active",
  pastDue: "past_due",
  canceled: "canceled",
  incomplete: "incomplete",
  /** Trial_State: forwarding allowed while TRIAL_FORWARDING is enabled. */
  trial: "trial",
} as const;

/** How a Call_Session ended. */
export const CALL_OUTCOMES = {
  connected: "connected",
  messageTaken: "message_taken",
  blocked: "blocked",
  callerHungUp: "caller_hung_up",
  seniorNoAnswer: "senior_no_answer",
  forwardingInactive: "forwarding_inactive",
} as const;

/** Names of the tools exposed to the live Listener agent. */
export const LISTENER_TOOLS = {
  warnSenior: "warn_senior",
  replyToSenior: "reply_to_senior",
  addFamily: "add_family",
} as const;

/** Minimum milliseconds between whispers to the Senior, per tool. */
export const WHISPER_COOLDOWN_MS = {
  warnSenior: 10_000,
  /** Shorter gap for `warn_senior` when the Senior is going along with the Caller. */
  warnSeniorGoingAlong: 4_000,
  replyToSenior: 4_000,
} as const;

/**
 * Keeps whispers from overlapping. A whisper is estimated to occupy the Senior's
 * line for `words / wordsPerSecond` seconds plus `paddingMs`.
 */
export const WHISPER_BUSY = {
  wordsPerSecond: 2.5,
  paddingMs: 1_000,
  /** Longest a going-along warning waits for the current whisper to finish. */
  maxGoingAlongWaitMs: 15_000,
} as const;

/** The `advice` values the model may pick in `warn_senior`. */
export const ADVICE_KEYS = {
  hangUpCallKnownNumber: "hang_up_call_known_number",
  dontShare: "dont_share",
  dontPay: "dont_pay",
  callBackLater: "call_back_later",
} as const;

/** Advice used when the model sends an unknown or missing `advice` value. */
export const DEFAULT_ADVICE_KEY = ADVICE_KEYS.dontShare;

/** Fixed advice sentences. The model picks a key; it never writes the sentence. */
export const ADVICE_SENTENCES = {
  [ADVICE_KEYS.hangUpCallKnownNumber]: "Hang up and call them back at a number you already have.",
  [ADVICE_KEYS.dontShare]: "Don't give any numbers, codes or account details.",
  [ADVICE_KEYS.dontPay]: "Don't pay or buy anything on this call.",
  [ADVICE_KEYS.callBackLater]: "Say you'll call back, then hang up.",
} as const;

/** One of the {@link ADVICE_KEYS} values. */
export type AdviceKey = (typeof ADVICE_KEYS)[keyof typeof ADVICE_KEYS];

/** Whether inbound calls are forwarded for a Senior. */
export const FORWARDING_STATES = {
  active: "active",
  inactive: "inactive",
} as const;

/** Senior_Dashboard text size preference values. */
export const TEXT_SIZES = {
  normal: "normal",
  large: "large",
  extraLarge: "extra_large",
} as const;

/** Senior_Dashboard contrast mode preference values. */
export const CONTRAST_MODES = {
  standard: "standard",
  high: "high",
} as const;

/** Protection status badge shown for each Senior on the Caregiver_Dashboard. */
export const SENIOR_STATUSES = {
  protected: "protected",
  needsAttention: "needs_attention",
  setupIncomplete: "setup_incomplete",
} as const;

/** Limits for Caregiver contact numbers, Senior preferences and test actions. */
export const CAREGIVER_DASHBOARD_LIMITS = {
  /** Most Caregiver_Contact_Numbers one Caregiver may store. */
  maxContactNumbers: 5,
  /** Longest allowed Caregiver_Contact_Number label, in characters. */
  contactLabelMaxLength: 50,
  /** Longest allowed Senior display name, in characters. */
  displayNameMaxLength: 50,
  /** Minimum milliseconds between test calls (and between test alerts) per Senior. */
  testCooldownMs: 60_000,
} as const;

/** One of the {@link TEXT_SIZES} values. */
export type TextSize = (typeof TEXT_SIZES)[keyof typeof TEXT_SIZES];
/** One of the {@link CONTRAST_MODES} values. */
export type ContrastMode = (typeof CONTRAST_MODES)[keyof typeof CONTRAST_MODES];
/** One of the {@link SENIOR_STATUSES} values. */
export type SeniorStatus = (typeof SENIOR_STATUSES)[keyof typeof SENIOR_STATUSES];

/** One of the {@link ROLES} values. */
export type Role = (typeof ROLES)[keyof typeof ROLES];
/** One of the {@link RISK_CATEGORIES} values. */
export type RiskCategory = (typeof RISK_CATEGORIES)[keyof typeof RISK_CATEGORIES];
/** One of the {@link CALL_DISPOSITIONS} values. */
export type CallDisposition = (typeof CALL_DISPOSITIONS)[keyof typeof CALL_DISPOSITIONS];
/** One of the {@link PROVISIONING_STATES} values. */
export type ProvisioningState = (typeof PROVISIONING_STATES)[keyof typeof PROVISIONING_STATES];
/** One of the {@link SUBSCRIPTION_STATES} values. */
export type SubscriptionState = (typeof SUBSCRIPTION_STATES)[keyof typeof SUBSCRIPTION_STATES];
/** One of the {@link CALL_OUTCOMES} values. */
export type CallOutcome = (typeof CALL_OUTCOMES)[keyof typeof CALL_OUTCOMES];
/** One of the {@link FORWARDING_STATES} values. */
export type ForwardingState = (typeof FORWARDING_STATES)[keyof typeof FORWARDING_STATES];
