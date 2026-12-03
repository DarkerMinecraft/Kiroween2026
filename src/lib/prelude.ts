import { constants, verify } from "node:crypto";
import { logError } from "@/lib/log-redaction";

/**
 * Prelude check status values Mabel acts on. Any other value (including the
 * PSD2-only transaction_missing / transaction_mismatch) is treated as "failure".
 */
export type PreludeCheckStatus = "success" | "failure" | "expired_or_not_found";

export type CreateVerificationResult =
  | { ok: true; verificationId: string; status: "success" | "retry" }
  | { ok: false; reason: "config_missing"; variable: "PRELUDE_API_KEY" }
  | { ok: false; reason: "rate_limited"; code: string; retryAfterSeconds: number }
  | { ok: false; reason: "blocked"; blockReason?: string }
  | { ok: false; reason: "send_failed" };

export type CheckVerificationResult =
  | { ok: true; status: PreludeCheckStatus }
  | { ok: false; reason: "config_missing"; variable: "PRELUDE_API_KEY" }
  | { ok: false; reason: "too_many_checks"; retryAfterSeconds: number }
  | { ok: false; reason: "send_failed" };

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const PRELUDE_BASE_URL = "https://api.prelude.dev";
const REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_AFTER_SECONDS = 60;
const SIGNATURE_PREFIX = "rsassa-pss-sha256=";
const CREATE_RATE_LIMIT_CODES: readonly string[] = [
  "rate_limited",
  "premature_retry",
  "too_many_attempts",
  "too_many_checks",
];

const readJson = async (response: Response): Promise<Record<string, unknown>> => {
  try {
    const body: unknown = await response.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const post = (
  fetchImpl: FetchLike,
  path: string,
  apiKey: string,
  body: Record<string, unknown>,
): Promise<Response> =>
  fetchImpl(`${PRELUDE_BASE_URL}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

const parseRetryAfter = (header: string | null): number => {
  const seconds = header === null ? NaN : Number.parseInt(header, 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_RETRY_AFTER_SECONDS;
};

/**
 * Brand shown in the SMS ("123456 is your verification code for Mabel"). Prelude ignores it
 * unless brand-per-request is enabled on the account. Override with PRELUDE_BRAND.
 * Prelude limits it to 30 characters of letters, digits, spaces and ' & - !.
 */
const DEFAULT_BRAND = "Mabel";
const BRAND_PATTERN = /^[A-Za-z0-9 '&!-]{1,30}$/;

const resolveBrand = (): string => {
  const configured = process.env.PRELUDE_BRAND?.trim();
  return configured && BRAND_PATTERN.test(configured) ? configured : DEFAULT_BRAND;
};

const buildCallbackUrl = (): string | undefined => {
  if (!process.env.PRELUDE_WEBHOOK_SECRET) return undefined;
  const base = process.env.APP_BASE_URL;
  if (!base) return undefined;
  return `${base.replace(/\/+$/, "")}/api/webhooks/prelude`;
};

/** Creates (or retries) a Prelude verification. Prelude generates and texts the code. */
export const createPhoneVerification = async (
  e164Number: string,
  fetchImpl: FetchLike = fetch,
): Promise<CreateVerificationResult> => {
  const apiKey = process.env.PRELUDE_API_KEY;
  if (!apiKey) return { ok: false, reason: "config_missing", variable: "PRELUDE_API_KEY" };

  const options: Record<string, unknown> = { code_size: 6, brand: resolveBrand() };
  const callbackUrl = buildCallbackUrl();
  if (callbackUrl) options.callback_url = callbackUrl;

  try {
    const response = await post(fetchImpl, "/v2/verification", apiKey, {
      target: { type: "phone_number", value: e164Number },
      options,
    });
    const body = await readJson(response);

    if (response.status === 429 && typeof body.code === "string" && CREATE_RATE_LIMIT_CODES.includes(body.code)) {
      logError(`prelude create verification: rate_limited code=${body.code}`);
      return {
        ok: false,
        reason: "rate_limited",
        code: body.code,
        retryAfterSeconds: parseRetryAfter(response.headers.get("Retry-After")),
      };
    }
    if (!response.ok) {
      logError(`prelude create verification: failed status=${response.status}`);
      return { ok: false, reason: "send_failed" };
    }

    const status = body.status;
    if (status === "blocked" || status === "challenged") {
      logError(`prelude create verification: ${status}`);
      return {
        ok: false,
        reason: "blocked",
        ...(typeof body.reason === "string" ? { blockReason: body.reason } : {}),
      };
    }
    if (status !== "success" && status !== "retry" && status !== "shadow_blocked") {
      logError("prelude create verification: unexpected status");
      return { ok: false, reason: "send_failed" };
    }
    if (typeof body.id !== "string" || body.id === "") {
      logError("prelude create verification: response missing id");
      return { ok: false, reason: "send_failed" };
    }
    const normalized = status === "retry" ? "retry" : "success";
    logError(`prelude create verification: id=${body.id} status=${normalized}`);
    return { ok: true, verificationId: body.id, status: normalized };
  } catch {
    logError("prelude create verification: request failed");
    return { ok: false, reason: "send_failed" };
  }
};

/** Checks a code for a phone number. The code and number are never logged. */
export const checkPhoneVerification = async (
  e164Number: string,
  code: string,
  fetchImpl: FetchLike = fetch,
): Promise<CheckVerificationResult> => {
  const apiKey = process.env.PRELUDE_API_KEY;
  if (!apiKey) return { ok: false, reason: "config_missing", variable: "PRELUDE_API_KEY" };

  try {
    const response = await post(fetchImpl, "/v2/verification/check", apiKey, {
      target: { type: "phone_number", value: e164Number },
      code,
    });
    const body = await readJson(response);

    if (response.status === 429 && body.code === "too_many_checks") {
      logError("prelude check verification: too_many_checks");
      return {
        ok: false,
        reason: "too_many_checks",
        retryAfterSeconds: parseRetryAfter(response.headers.get("Retry-After")),
      };
    }
    if (!response.ok || typeof body.status !== "string") {
      logError(`prelude check verification: failed status=${response.status}`);
      return { ok: false, reason: "send_failed" };
    }
    const status: PreludeCheckStatus =
      body.status === "success" || body.status === "expired_or_not_found" ? body.status : "failure";
    const idPart = typeof body.id === "string" ? ` id=${body.id}` : "";
    logError(`prelude check verification:${idPart} status=${status}`);
    return { ok: true, status };
  } catch {
    logError("prelude check verification: request failed");
    return { ok: false, reason: "send_failed" };
  }
};

/**
 * Verifies a Prelude webhook signature (RSASSA-PSS, SHA-256) over the raw body.
 * Returns false for a missing key, missing or malformed header, or any error.
 */
export const verifyPreludeWebhook = (
  signatureHeader: string | null,
  rawBody: Buffer | string,
  publicKeyPem: string | undefined = process.env.PRELUDE_WEBHOOK_SECRET,
): boolean => {
  if (!publicKeyPem || !signatureHeader) return false;
  if (!signatureHeader.startsWith(SIGNATURE_PREFIX)) return false;
  const encoded = signatureHeader.slice(SIGNATURE_PREFIX.length);
  if (!encoded || !/^[A-Za-z0-9_-]+=*$/.test(encoded)) return false;

  try {
    const signature = Buffer.from(encoded, "base64url");
    return verify(
      "sha256",
      typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody,
      {
        key: publicKeyPem.replace(/\\n/g, "\n"),
        padding: constants.RSA_PKCS1_PSS_PADDING,
        saltLength: constants.RSA_PSS_SALTLEN_AUTO,
      },
      signature,
    );
  } catch {
    return false;
  }
};
