import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { logError, redactSecrets, REDACTED } from "./log-redaction";
import { verifySignalwireSignature, verifyWebhookToken } from "./webhook-auth";

const URL_BASE = "https://example.com/api/telephony/inbound";

describe("verifyWebhookToken", () => {
  beforeEach(() => {
    process.env.TELEPHONY_WEBHOOK_SECRET = "s3cret";
  });
  afterEach(() => {
    delete process.env.TELEPHONY_WEBHOOK_SECRET;
  });

  it("accepts the matching token", () => {
    expect(verifyWebhookToken(new Request(`${URL_BASE}?token=s3cret`))).toBe(true);
  });

  it("rejects missing, wrong, and different-length tokens", () => {
    expect(verifyWebhookToken(new Request(URL_BASE))).toBe(false);
    expect(verifyWebhookToken(new Request(`${URL_BASE}?token=s3creX`))).toBe(false);
    expect(verifyWebhookToken(new Request(`${URL_BASE}?token=short`))).toBe(false);
  });

  it("rejects everything when the secret is unset", () => {
    delete process.env.TELEPHONY_WEBHOOK_SECRET;
    expect(verifyWebhookToken(new Request(`${URL_BASE}?token=`))).toBe(false);
    expect(verifyWebhookToken(new Request(`${URL_BASE}?token=x`))).toBe(false);
  });
});

describe("verifySignalwireSignature", () => {
  const key = "signing-key";
  const body = "call_id=abc&from=%2B15551234567";
  const sign = (url: string, raw: string, k = key) =>
    createHmac("sha1", k).update(url + raw).digest("hex");
  const req = (signature?: string) =>
    new Request(URL_BASE, {
      method: "POST",
      body,
      headers: signature ? { "X-Signalwire-Signature": signature } : {},
    });

  it("accepts a valid signature", () => {
    expect(verifySignalwireSignature(req(sign(URL_BASE, body)), body, key)).toBe(true);
  });

  it("rejects tampered body, wrong key, missing header, and missing key", () => {
    expect(verifySignalwireSignature(req(sign(URL_BASE, body)), body + "x", key)).toBe(false);
    expect(verifySignalwireSignature(req(sign(URL_BASE, body, "other")), body, key)).toBe(false);
    expect(verifySignalwireSignature(req(), body, key)).toBe(false);
    expect(verifySignalwireSignature(req(sign(URL_BASE, body)), body, "")).toBe(false);
  });

  it("falls back to SIGNALWIRE_SIGNING_KEY", () => {
    process.env.SIGNALWIRE_SIGNING_KEY = key;
    try {
      expect(verifySignalwireSignature(req(sign(URL_BASE, body)), body)).toBe(true);
    } finally {
      delete process.env.SIGNALWIRE_SIGNING_KEY;
    }
  });
});

describe("verifySignalwireSignature behind a tunnel (APP_BASE_URL)", () => {
  const key = "signing-key";
  const body = "call_id=abc";
  const path = "/api/telephony/inbound?token=tok";
  const localUrl = `http://localhost:3001${path}`;
  const publicUrl = `https://abc123.ngrok-free.app${path}`;
  const sign = (url: string) => createHmac("sha1", key).update(url + body).digest("hex");
  const req = (signature: string) =>
    new Request(localUrl, {
      method: "POST",
      body,
      headers: { "X-Signalwire-Signature": signature },
    });

  afterEach(() => {
    delete process.env.APP_BASE_URL;
  });

  it.each(["https://abc123.ngrok-free.app", "https://abc123.ngrok-free.app/", "https://abc123.ngrok-free.app//"])(
    "signs the public URL when APP_BASE_URL=%s",
    (base) => {
      process.env.APP_BASE_URL = base;
      expect(verifySignalwireSignature(req(sign(publicUrl)), body, key)).toBe(true);
      expect(verifySignalwireSignature(req(sign(localUrl)), body, key)).toBe(false);
    },
  );

  it("falls back to request.url when APP_BASE_URL is unset or empty", () => {
    delete process.env.APP_BASE_URL;
    expect(verifySignalwireSignature(req(sign(localUrl)), body, key)).toBe(true);
    expect(verifySignalwireSignature(req(sign(publicUrl)), body, key)).toBe(false);
    process.env.APP_BASE_URL = "";
    expect(verifySignalwireSignature(req(sign(localUrl)), body, key)).toBe(true);
  });

  it("ignores X-Forwarded-Host", () => {
    process.env.APP_BASE_URL = "https://abc123.ngrok-free.app";
    const forged = new Request(localUrl, {
      method: "POST",
      body,
      headers: {
        "X-Signalwire-Signature": sign("https://evil.example" + path),
        "X-Forwarded-Host": "evil.example",
      },
    });
    expect(verifySignalwireSignature(forged, body, key)).toBe(false);
  });
});

describe("verifySignalwireSignature query param order", () => {
  const key = "signing-key";
  const body = "call_id=abc";
  const base = "https://example.com/api/telephony/alert-status";
  const sign = (url: string, k = key) => createHmac("sha1", k).update(url + body).digest("hex");
  const req = (url: string, signature: string) =>
    new Request(url, { method: "POST", body, headers: { "X-Signalwire-Signature": signature } });

  afterEach(() => {
    delete process.env.APP_BASE_URL;
  });

  it("accepts a signature over token-then-session when delivered session-then-token", () => {
    const signed = sign(`${base}?token=tok&session=s1`);
    expect(verifySignalwireSignature(req(`${base}?session=s1&token=tok`, signed), body, key)).toBe(true);
  });

  it("applies the reordering with APP_BASE_URL", () => {
    process.env.APP_BASE_URL = "https://abc123.ngrok-free.app";
    const signed = sign("https://abc123.ngrok-free.app/api/telephony/alert-status?token=tok&session=s1");
    expect(
      verifySignalwireSignature(req("http://localhost:3001/api/telephony/alert-status?session=s1&token=tok", signed), body, key),
    ).toBe(true);
  });

  it("still accepts the delivered order", () => {
    const url = `${base}?session=s1&token=tok`;
    expect(verifySignalwireSignature(req(url, sign(url)), body, key)).toBe(true);
  });

  it("rejects a wrong signature, a wrong key, and different param values", () => {
    const url = `${base}?session=s1&token=tok`;
    expect(verifySignalwireSignature(req(url, "0".repeat(40)), body, key)).toBe(false);
    expect(verifySignalwireSignature(req(url, sign(`${base}?token=tok&session=s1`, "other")), body, key)).toBe(false);
    expect(verifySignalwireSignature(req(url, sign(`${base}?token=tok&session=s2`)), body, key)).toBe(false);
  });

  it("permutes up to 4 params", () => {
    const signed = sign(`${base}?a=1&b=2&c=3&d=4`);
    expect(verifySignalwireSignature(req(`${base}?d=4&c=3&b=2&a=1`, signed), body, key)).toBe(true);
  });

  it("with more than 4 params only accepts the delivered order", () => {
    const delivered = `${base}?e=5&d=4&c=3&b=2&a=1`;
    expect(verifySignalwireSignature(req(delivered, sign(`${base}?a=1&b=2&c=3&d=4&e=5`)), body, key)).toBe(false);
    expect(verifySignalwireSignature(req(delivered, sign(delivered)), body, key)).toBe(true);
  });

  it("handles duplicate keys by reordering pairs without dropping any", () => {
    const delivered = `${base}?t=1&t=2&x=3`;
    expect(verifySignalwireSignature(req(delivered, sign(`${base}?x=3&t=2&t=1`)), body, key)).toBe(true);
    expect(verifySignalwireSignature(req(delivered, sign(`${base}?t=1&x=3`)), body, key)).toBe(false);
  });

  it("does not accept a signature over a URL with different params or path", () => {
    const delivered = `${base}?session=s1&token=tok`;
    expect(verifySignalwireSignature(req(delivered, sign(`${base}/x?token=tok&session=s1`)), body, key)).toBe(false);
  });
});

describe("log redaction", () => {
  beforeEach(() => {
    process.env.SIGNALWIRE_API_TOKEN = "PT-supersecret";
  });
  afterEach(() => {
    delete process.env.SIGNALWIRE_API_TOKEN;
  });

  it("removes the API token from text", () => {
    const out = redactSecrets("Authorization failed for PT-supersecret twice PT-supersecret");
    expect(out).not.toContain("PT-supersecret");
    expect(out).toContain(REDACTED);
  });

  it("never writes the token via logError, including inside errors and objects", () => {
    const calls: string[] = [];
    const original = console.error;
    console.error = (...a: unknown[]) => calls.push(a.join(" "));
    try {
      logError(new Error("bad PT-supersecret"), { auth: "PT-supersecret" });
    } finally {
      console.error = original;
    }
    expect(calls.join("")).not.toContain("PT-supersecret");
  });
});
