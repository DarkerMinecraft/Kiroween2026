import { createHmac, timingSafeEqual } from "node:crypto";

/** Header SignalWire sets on SWML document requests (HMAC-SHA1 hex). */
export const SIGNALWIRE_SIGNATURE_HEADER = "x-signalwire-signature";

/** Constant-time string comparison that is safe for unequal lengths. */
const safeEqual = (a: string, b: string): boolean => {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
};

/**
 * Validates the `token` query parameter against `TELEPHONY_WEBHOOK_SECRET`
 * with a constant-time comparison. Returns `false` when the secret is unset or
 * the token is absent or mismatched.
 */
export const verifyWebhookToken = (request: Request): boolean => {
  const secret = process.env.TELEPHONY_WEBHOOK_SECRET;
  if (!secret) return false;

  let token: string | null;
  try {
    token = new URL(request.url).searchParams.get("token");
  } catch {
    return false;
  }
  if (!token) return false;

  return safeEqual(token, secret);
};

/**
 * The public URL SignalWire signed: `APP_BASE_URL` + the request's path and
 * query. Behind a tunnel/proxy `request.url` carries the local origin, so it
 * is only used when `APP_BASE_URL` is unset or empty. Forwarded headers are
 * deliberately ignored (client-controlled).
 */
const getPublicUrl = (request: Request): string => {
  const base = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  if (!base) return request.url;
  try {
    const { pathname, search } = new URL(request.url);
    return base + pathname + search;
  } catch {
    return request.url;
  }
};

const MAX_PERMUTED_PARAMS = 4;

const permutations = <T>(items: T[]): T[][] => {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
};

/**
 * Candidate URLs to check. SignalWire signs the query in the order we sent it
 * but delivers it reordered, so the delivered URL comes first, followed by
 * every other ordering of its raw query pairs (only up to 4 pairs). Duplicate
 * pairs yield each distinct ordering once.
 */
const getCandidateUrls = (request: Request): string[] => {
  const delivered = getPublicUrl(request);
  const queryStart = delivered.indexOf("?");
  if (queryStart === -1) return [delivered];

  const prefix = delivered.slice(0, queryStart);
  const pairs = delivered
    .slice(queryStart + 1)
    .split("&")
    .filter((pair) => pair.length > 0);
  if (pairs.length < 2 || pairs.length > MAX_PERMUTED_PARAMS) return [delivered];

  const candidates = new Set<string>([delivered]);
  for (const order of permutations(pairs)) candidates.add(`${prefix}?${order.join("&")}`);
  return [...candidates];
};

/**
 * Verifies `X-Signalwire-Signature`: the hex HMAC-SHA1 of the exact public URL
 * (in delivered or any other query-param order) concatenated with the raw
 * request body, keyed with the project signing key.
 *
 * @param request The incoming request (its URL must be the public URL).
 * @param rawBody The unparsed request body.
 * @param signingKey Defaults to `SIGNALWIRE_SIGNING_KEY`.
 */
export const verifySignalwireSignature = (
  request: Request,
  rawBody: string,
  signingKey: string | undefined = process.env.SIGNALWIRE_SIGNING_KEY,
): boolean => {
  if (!signingKey) return false;

  const provided = request.headers.get(SIGNALWIRE_SIGNATURE_HEADER);
  if (!provided) return false;

  const normalized = provided.trim().toLowerCase();
  let matched = false;
  for (const url of getCandidateUrls(request)) {
    const expected = createHmac("sha1", signingKey)
      .update(url + rawBody)
      .digest("hex");
    if (safeEqual(normalized, expected)) matched = true;
  }
  return matched;
};
