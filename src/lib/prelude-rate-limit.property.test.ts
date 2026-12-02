import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { checkPhoneVerification, createPhoneVerification, type FetchLike } from "@/lib/prelude";

// The 3-sends-per-60-minutes limit (Property 13) is enforced in the action layer and
// covered by verification-rate-limit.property.test.ts. This file covers how Prelude's
// own rate-limit responses surface (Property 14).

const RUNS = { numRuns: 100 };
const CREATE_CODES = ["rate_limited", "premature_retry", "too_many_attempts", "too_many_checks"] as const;

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

beforeEach(() => {
  vi.stubEnv("PRELUDE_API_KEY", "fake-prelude-key");
  (["error", "log", "warn", "info"] as const).forEach((m) =>
    vi.spyOn(console, m).mockImplementation(() => {}),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Prelude rate-limit surfacing", () => {
  // Feature: registration-phone-email-verification, Property 14: Prelude rate-limit responses surface the right wait window
  // **Validates: Requirements 3.8, 3.9, 3.10**
  it("surfaces the code and Retry-After seconds from a create 429", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...CREATE_CODES),
        fc.integer({ min: 1, max: 86_400 }),
        async (code, seconds) => {
          const fetchFake = vi.fn<FetchLike>(async () =>
            jsonResponse(429, { code }, { "Retry-After": String(seconds) }),
          );
          const result = await createPhoneVerification("+15555550123", fetchFake);
          expect(result).toEqual({ ok: false, reason: "rate_limited", code, retryAfterSeconds: seconds });
        },
      ),
      RUNS,
    );
  });

  // Feature: registration-phone-email-verification, Property 14: Prelude rate-limit responses surface the right wait window
  // **Validates: Requirements 3.8, 3.9, 3.10**
  it("falls back to a positive default wait when Retry-After is missing or invalid (create)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...CREATE_CODES),
        fc.option(fc.constantFrom("", "abc", "0", "-5"), { nil: undefined }),
        async (code, header) => {
          const headers: Record<string, string> = header === undefined ? {} : { "Retry-After": header };
          const fetchFake = vi.fn<FetchLike>(async () => jsonResponse(429, { code }, headers));
          const result = await createPhoneVerification("+15555550123", fetchFake);
          if (!result.ok && result.reason === "rate_limited") {
            expect(result.retryAfterSeconds).toBeGreaterThan(0);
          } else {
            throw new Error("expected rate_limited");
          }
        },
      ),
      RUNS,
    );
  });

  // Feature: registration-phone-email-verification, Property 14: Prelude rate-limit responses surface the right wait window
  // **Validates: Requirements 3.10, 7.2, 10.5**
  it("surfaces too_many_checks with its Retry-After seconds on check", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 86_400 }), async (seconds) => {
        const fetchFake = vi.fn<FetchLike>(async () =>
          jsonResponse(429, { code: "too_many_checks" }, { "Retry-After": String(seconds) }),
        );
        const result = await checkPhoneVerification("+15555550123", "123456", fetchFake);
        expect(result).toEqual({ ok: false, reason: "too_many_checks", retryAfterSeconds: seconds });
      }),
      RUNS,
    );
  });

  // Feature: registration-phone-email-verification, Property 14: Prelude rate-limit responses surface the right wait window
  // **Validates: Requirements 3.10, 7.2**
  it("falls back to a positive default wait when Retry-After is missing or invalid (check)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.option(fc.constantFrom("", "abc", "0", "-5"), { nil: undefined }),
        async (header) => {
          const headers: Record<string, string> = header === undefined ? {} : { "Retry-After": header };
          const fetchFake = vi.fn<FetchLike>(async () => jsonResponse(429, { code: "too_many_checks" }, headers));
          const result = await checkPhoneVerification("+15555550123", "123456", fetchFake);
          if (!result.ok && result.reason === "too_many_checks") {
            expect(result.retryAfterSeconds).toBeGreaterThan(0);
          } else {
            throw new Error("expected too_many_checks");
          }
        },
      ),
      RUNS,
    );
  });
});
