import { logError } from "@/lib/log-redaction";
import { verifyPreludeWebhook } from "@/lib/prelude";

export const POST = async (request: Request): Promise<Response> => {
  const publicKey = process.env.PRELUDE_WEBHOOK_SECRET;
  if (!publicKey) {
    logError("prelude webhook: PRELUDE_WEBHOOK_SECRET is not configured");
    return new Response(null, { status: 503 });
  }

  const rawBody = Buffer.from(await request.arrayBuffer());
  const isValid = verifyPreludeWebhook(
    request.headers.get("x-webhook-signature"),
    rawBody,
    publicKey,
  );
  if (!isValid) return new Response(null, { status: 401 });

  // Verification is check-driven; the webhook is acknowledged only.
  return new Response(null, { status: 200 });
};
