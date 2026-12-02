import { logError } from "@/lib/log-redaction";

const RESEND_URL = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000;

export interface SendEmailInput {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

export type SendEmailResult =
  | { ok: true }
  | { ok: false; reason: "config_missing"; variable: string }
  | { ok: false; reason: "send_failed" };

export type FetchLike = typeof fetch;

/**
 * Sends one email through Resend. Env vars are read lazily so a missing
 * variable never throws at import time. The optional `fetchImpl` lets tests
 * inject a fake. Provider errors are logged without the API key, the
 * recipient, or the response body, and are never returned to the caller.
 */
export const sendEmail = async (
  input: SendEmailInput,
  fetchImpl: FetchLike = fetch,
): Promise<SendEmailResult> => {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, reason: "config_missing", variable: "RESEND_API_KEY" };
  const from = process.env.RESEND_FROM_EMAIL;
  if (!from) return { ok: false, reason: "config_missing", variable: "RESEND_FROM_EMAIL" };

  try {
    const response = await fetchImpl(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      logError("[email] Resend request failed", { status: response.status });
      return { ok: false, reason: "send_failed" };
    }
    return { ok: true };
  } catch (error) {
    logError("[email] Resend request threw", {
      name: error instanceof Error ? error.name : "unknown",
    });
    return { ok: false, reason: "send_failed" };
  }
};
