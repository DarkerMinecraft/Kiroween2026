import { constants, generateKeyPairSync, sign } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { verifyPreludeWebhook } from "./prelude";

// Feature: registration-phone-email-verification, Property 18: Prelude webhook
// signatures verify correctly and reject tampering.
// **Validates: Requirements 3.16, 8.4**

const PREFIX = "rsassa-pss-sha256=";
const RUNS = { numRuns: 50 };

const makeKeyPair = () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { publicKey, privateKey };
};

const keyA = makeKeyPair();
const keyB = makeKeyPair();

const signBody = (privateKey: string, body: Buffer): string =>
  sign("sha256", body, {
    key: privateKey,
    padding: constants.RSA_PKCS1_PSS_PADDING,
    saltLength: constants.RSA_PSS_SALTLEN_MAX_SIGN,
  }).toString("base64url");

const bodyArb = fc.uint8Array({ minLength: 1, maxLength: 200 }).map((bytes) => Buffer.from(bytes));

describe("verifyPreludeWebhook (property)", () => {
  it("verifies a correctly signed raw body", () => {
    fc.assert(
      fc.property(bodyArb, (body) => {
        const header = `${PREFIX}${signBody(keyA.privateKey, body)}`;
        expect(verifyPreludeWebhook(header, body, keyA.publicKey)).toBe(true);
      }),
      RUNS,
    );
  });

  it("verifies a PEM whose newlines are written as \\n escapes", () => {
    const body = Buffer.from('{"ok":true}');
    const header = `${PREFIX}${signBody(keyA.privateKey, body)}`;
    const escaped = keyA.publicKey.trim().replace(/\n/g, "\\n");
    expect(verifyPreludeWebhook(header, body, escaped)).toBe(true);
  });

  it("rejects a body with any single byte changed", () => {
    fc.assert(
      fc.property(bodyArb, fc.nat({ max: 1000 }), fc.integer({ min: 1, max: 255 }), (body, index, delta) => {
        const header = `${PREFIX}${signBody(keyA.privateKey, body)}`;
        const tampered = Buffer.from(body);
        const position = index % tampered.length;
        tampered[position] = (tampered[position] + delta) % 256;
        expect(verifyPreludeWebhook(header, tampered, keyA.publicKey)).toBe(false);
      }),
      RUNS,
    );
  });

  it("rejects a signature with any single byte changed", () => {
    fc.assert(
      fc.property(bodyArb, fc.nat({ max: 1000 }), fc.integer({ min: 1, max: 255 }), (body, index, delta) => {
        const signature = Buffer.from(signBody(keyA.privateKey, body), "base64url");
        const position = index % signature.length;
        signature[position] = (signature[position] + delta) % 256;
        const header = `${PREFIX}${signature.toString("base64url")}`;
        expect(verifyPreludeWebhook(header, body, keyA.publicKey)).toBe(false);
      }),
      RUNS,
    );
  });

  it("rejects a signature checked against a different public key", () => {
    fc.assert(
      fc.property(bodyArb, (body) => {
        const header = `${PREFIX}${signBody(keyA.privateKey, body)}`;
        expect(verifyPreludeWebhook(header, body, keyB.publicKey)).toBe(false);
      }),
      RUNS,
    );
  });

  it("rejects a missing, empty, unprefixed or malformed header", () => {
    fc.assert(
      fc.property(bodyArb, (body) => {
        const encoded = signBody(keyA.privateKey, body);
        expect(verifyPreludeWebhook(null, body, keyA.publicKey)).toBe(false);
        expect(verifyPreludeWebhook("", body, keyA.publicKey)).toBe(false);
        expect(verifyPreludeWebhook(PREFIX, body, keyA.publicKey)).toBe(false);
        expect(verifyPreludeWebhook(encoded, body, keyA.publicKey)).toBe(false);
        expect(verifyPreludeWebhook(`rsa=${encoded}`, body, keyA.publicKey)).toBe(false);
        expect(verifyPreludeWebhook(`${PREFIX}not base64 !!`, body, keyA.publicKey)).toBe(false);
      }),
      RUNS,
    );
  });

  it("rejects when the public key is missing or not a valid PEM", () => {
    const body = Buffer.from("hello");
    const header = `${PREFIX}${signBody(keyA.privateKey, body)}`;
    expect(verifyPreludeWebhook(header, body, "")).toBe(false);
    expect(verifyPreludeWebhook(header, body, "not a pem")).toBe(false);
  });
});
