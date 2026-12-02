import { constants, generateKeyPairSync, sign } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const prismaAccess = vi.hoisted(() => vi.fn());

// Any property access on the Prisma client counts as database access.
vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy(
    {},
    {
      get: (_target, property) => {
        prismaAccess(property);
        return undefined;
      },
    },
  ),
}));

import { POST } from "./route";

const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

const body = JSON.stringify({ type: "verify.authentication", payload: { id: "vrf_test" } });

const signature = (): string =>
  `rsassa-pss-sha256=${sign("sha256", Buffer.from(body), {
    key: privateKey,
    padding: constants.RSA_PKCS1_PSS_PADDING,
    saltLength: constants.RSA_PSS_SALTLEN_MAX_SIGN,
  }).toString("base64url")}`;

const makeRequest = (headerValue?: string): Request =>
  new Request("http://localhost/api/webhooks/prelude", {
    method: "POST",
    headers: headerValue === undefined ? {} : { "x-webhook-signature": headerValue },
    body,
  });

describe("POST /api/webhooks/prelude", () => {
  beforeAll(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    prismaAccess.mockClear();
  });

  it("returns 503 when PRELUDE_WEBHOOK_SECRET is unset", async () => {
    vi.stubEnv("PRELUDE_WEBHOOK_SECRET", "");
    const response = await POST(makeRequest(signature()));
    expect(response.status).toBe(503);
    expect(prismaAccess).not.toHaveBeenCalled();
  });

  it("returns 401 for a missing, malformed or non-verifying signature", async () => {
    vi.stubEnv("PRELUDE_WEBHOOK_SECRET", publicKey);
    expect((await POST(makeRequest())).status).toBe(401);
    expect((await POST(makeRequest("rsassa-pss-sha256=%%%"))).status).toBe(401);
    expect((await POST(makeRequest(signature().slice(0, -4) + "AAAA"))).status).toBe(401);
    expect(prismaAccess).not.toHaveBeenCalled();
  });

  it("returns 200 for a valid signature, with the key given as \\n escapes", async () => {
    vi.stubEnv("PRELUDE_WEBHOOK_SECRET", publicKey.trim().replace(/\n/g, "\\n"));
    const response = await POST(makeRequest(signature()));
    expect(response.status).toBe(200);
    expect(prismaAccess).not.toHaveBeenCalled();
  });
});
