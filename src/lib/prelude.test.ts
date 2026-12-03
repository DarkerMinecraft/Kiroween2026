import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { checkPhoneVerification, createPhoneVerification, type FetchLike } from "@/lib/prelude";

const API_KEY = "fake-prelude-key";
const CREATE_URL = "https://api.prelude.dev/v2/verification";
const CHECK_URL = "https://api.prelude.dev/v2/verification/check";
const RUNS = { numRuns: 100 };

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

const makeFetch = (impl: () => Promise<Response>) => vi.fn<FetchLike>(async () => impl());

let logSpies: ReturnType<typeof vi.spyOn>[];

const capturedLogs = (): string =>
  logSpies.flatMap((spy) => spy.mock.calls.map((args: unknown[]) => args.map(String).join(" "))).join("\n");

beforeEach(() => {
  vi.stubEnv("PRELUDE_API_KEY", API_KEY);
  vi.stubEnv("PRELUDE_WEBHOOK_SECRET", "");
  vi.stubEnv("APP_BASE_URL", "https://app.example.test");
  logSpies = (["error", "log", "warn", "info"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {}),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const e164Arb = fc.integer({ min: 2_000_000_000, max: 9_999_999_999 }).map((n) => `+1${n}`);
const codeArb = fc.integer({ min: 0, max: 999_999 }).map((n) => String(n).padStart(6, "0"));

describe("createPhoneVerification request shape (3.2)", () => {
  it("sends PRELUDE_BRAND as options.brand and falls back to Mabel when it is invalid", async () => {
    const send = async (brand: string) => {
      vi.stubEnv("PRELUDE_BRAND", brand);
      const fetchFake = makeFetch(async () => jsonResponse(200, { id: "vrf_abc", status: "success" }));
      await createPhoneVerification("+15555550123", fetchFake);
      return JSON.parse(fetchFake.mock.calls[0][1]?.body as string).options.brand;
    };
    expect(await send("Mabel Care")).toBe("Mabel Care");
    expect(await send("https://evil.test")).toBe("Mabel");
    expect(await send("")).toBe("Mabel");
  });

  it("POSTs target and code_size with bearer auth and a timeout signal", async () => {
    const fetchFake = makeFetch(async () => jsonResponse(200, { id: "vrf_abc", status: "success" }));
    const result = await createPhoneVerification("+15555550123", fetchFake);

    expect(result).toEqual({ ok: true, verificationId: "vrf_abc", status: "success" });
    expect(fetchFake).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFake.mock.calls[0];
    expect(url).toBe(CREATE_URL);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init?.body as string)).toEqual({
      target: { type: "phone_number", value: "+15555550123" },
      options: { code_size: 6, brand: "Mabel" },
    });
  });

  it("includes options.callback_url only when PRELUDE_WEBHOOK_SECRET is set", async () => {
    vi.stubEnv("PRELUDE_WEBHOOK_SECRET", "fake-pem");
    const fetchFake = makeFetch(async () => jsonResponse(200, { id: "vrf_abc", status: "success" }));
    await createPhoneVerification("+15555550123", fetchFake);
    const body = JSON.parse(fetchFake.mock.calls[0][1]?.body as string);
    expect(body.options).toEqual({
      code_size: 6,
      brand: "Mabel",
      callback_url: "https://app.example.test/api/webhooks/prelude",
    });
  });
});

describe("createPhoneVerification status mapping", () => {
  it("maps success and retry to ok with the vrf_ id", async () => {
    const retry = makeFetch(async () => jsonResponse(200, { id: "vrf_r", status: "retry" }));
    expect(await createPhoneVerification("+15555550123", retry)).toEqual({
      ok: true,
      verificationId: "vrf_r",
      status: "retry",
    });
  });

  it("treats shadow_blocked as ok", async () => {
    const fetchFake = makeFetch(async () => jsonResponse(200, { id: "vrf_s", status: "shadow_blocked" }));
    expect(await createPhoneVerification("+15555550123", fetchFake)).toMatchObject({
      ok: true,
      verificationId: "vrf_s",
    });
  });

  it.each(["blocked", "challenged"])("maps %s to a blocked failure carrying only reason", async (status) => {
    const fetchFake = makeFetch(async () =>
      jsonResponse(200, { id: "vrf_x", status, reason: "suspicious", extra: "ignored" }),
    );
    expect(await createPhoneVerification("+15555550123", fetchFake)).toEqual({
      ok: false,
      reason: "blocked",
      blockReason: "suspicious",
    });
  });
});

describe("429 code and Retry-After parsing (3.14)", () => {
  const rateLimited = (code: string, headers: Record<string, string>) =>
    makeFetch(async () => jsonResponse(429, { code }, headers));

  it.each(["rate_limited", "premature_retry", "too_many_attempts", "too_many_checks"])(
    "maps 429 %s to rate_limited with a positive integer Retry-After",
    async (code) => {
      expect(await createPhoneVerification("+15555550123", rateLimited(code, { "Retry-After": "42" }))).toEqual({
        ok: false,
        reason: "rate_limited",
        code,
        retryAfterSeconds: 42,
      });
    },
  );

  it.each([[{}], [{ "Retry-After": "abc" }], [{ "Retry-After": "0" }], [{ "Retry-After": "-5" }]])(
    "falls back to 60 seconds for %j",
    async (headers) => {
      expect(await createPhoneVerification("+15555550123", rateLimited("rate_limited", headers))).toMatchObject({
        reason: "rate_limited",
        retryAfterSeconds: 60,
      });
    },
  );

  it("treats a 429 with an unknown code as send_failed", async () => {
    expect(await createPhoneVerification("+15555550123", rateLimited("other", {}))).toEqual({
      ok: false,
      reason: "send_failed",
    });
  });
});

describe("checkPhoneVerification (3.5)", () => {
  it("POSTs target and code to the check URL", async () => {
    const fetchFake = makeFetch(async () => jsonResponse(200, { status: "success", id: "vrf_abc" }));
    const result = await checkPhoneVerification("+15555550123", "123456", fetchFake);

    expect(result).toEqual({ ok: true, status: "success" });
    const [url, init] = fetchFake.mock.calls[0];
    expect(url).toBe(CHECK_URL);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init?.body as string)).toEqual({
      target: { type: "phone_number", value: "+15555550123" },
      code: "123456",
    });
  });

  it.each([
    ["success", "success"],
    ["failure", "failure"],
    ["expired_or_not_found", "expired_or_not_found"],
    ["transaction_missing", "failure"],
    ["something_new", "failure"],
  ])("maps check status %s to %s", async (status, expected) => {
    const fetchFake = makeFetch(async () => jsonResponse(200, { status }));
    expect(await checkPhoneVerification("+15555550123", "123456", fetchFake)).toEqual({
      ok: true,
      status: expected,
    });
  });

  it("maps 429 too_many_checks with Retry-After", async () => {
    const fetchFake = makeFetch(async () =>
      jsonResponse(429, { code: "too_many_checks" }, { "Retry-After": "300" }),
    );
    expect(await checkPhoneVerification("+15555550123", "123456", fetchFake)).toEqual({
      ok: false,
      reason: "too_many_checks",
      retryAfterSeconds: 300,
    });
  });

  it("falls back to 60 seconds when Retry-After is missing", async () => {
    const fetchFake = makeFetch(async () => jsonResponse(429, { code: "too_many_checks" }));
    expect(await checkPhoneVerification("+15555550123", "123456", fetchFake)).toMatchObject({
      reason: "too_many_checks",
      retryAfterSeconds: 60,
    });
  });
});

describe("send_failed on other errors and timeouts", () => {
  it("returns send_failed when fetch aborts with a timeout", async () => {
    const timeout = makeFetch(async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    expect(await createPhoneVerification("+15555550123", timeout)).toEqual({ ok: false, reason: "send_failed" });
    expect(await checkPhoneVerification("+15555550123", "123456", timeout)).toEqual({
      ok: false,
      reason: "send_failed",
    });
  });

  it("returns send_failed for a 500 response", async () => {
    const fetchFake = makeFetch(async () => jsonResponse(500, { code: "internal" }));
    expect(await createPhoneVerification("+15555550123", fetchFake)).toEqual({ ok: false, reason: "send_failed" });
    expect(await checkPhoneVerification("+15555550123", "123456", fetchFake)).toEqual({
      ok: false,
      reason: "send_failed",
    });
  });
});

describe("Property 15: Unexpected Prelude failures never throw", () => {
  // Feature: registration-phone-email-verification, Property 15: Unexpected Prelude failures never throw and never change the Account
  it("returns send_failed for any other error status, malformed body or network failure", async () => {
    const failureArb = fc.oneof(
      fc.record({
        kind: fc.constant("status" as const),
        status: fc.constantFrom(400, 401, 403, 404, 409, 500, 502, 503, 504),
        code: fc.string({ maxLength: 12 }),
      }),
      fc.record({ kind: fc.constant("network" as const) }),
      fc.record({ kind: fc.constant("badjson" as const) }),
      fc.record({ kind: fc.constant("noid" as const) }),
    );

    await fc.assert(
      fc.asyncProperty(failureArb, e164Arb, codeArb, async (failure, phone, code) => {
        const impl = async (): Promise<Response> => {
          switch (failure.kind) {
            case "status":
              return jsonResponse(failure.status, { code: failure.code });
            case "network":
              throw new Error("timeout");
            case "badjson":
              return new Response("not json", { status: 200 });
            case "noid":
              return jsonResponse(200, { status: "success" });
          }
        };
        const create = await createPhoneVerification(phone, makeFetch(impl));
        expect(create).toEqual({ ok: false, reason: "send_failed" });
        if (failure.kind !== "noid") {
          const check = await checkPhoneVerification(phone, code, makeFetch(impl));
          expect(check).toEqual({ ok: false, reason: "send_failed" });
        }
      }),
      RUNS,
    );
  });
});

describe("Property 16: No Prelude call is made while unconfigured", () => {
  // Feature: registration-phone-email-verification, Property 16: No Prelude call is made while unconfigured
  it("makes no request and reports config_missing when PRELUDE_API_KEY is unset", async () => {
    vi.stubEnv("PRELUDE_API_KEY", "");
    await fc.assert(
      fc.asyncProperty(e164Arb, codeArb, async (phone, code) => {
        const fetchFake = makeFetch(async () => jsonResponse(200, { id: "vrf_abc", status: "success" }));
        expect(await createPhoneVerification(phone, fetchFake)).toEqual({
          ok: false,
          reason: "config_missing",
          variable: "PRELUDE_API_KEY",
        });
        expect(await checkPhoneVerification(phone, code, fetchFake)).toEqual({
          ok: false,
          reason: "config_missing",
          variable: "PRELUDE_API_KEY",
        });
        expect(fetchFake).not.toHaveBeenCalled();
      }),
      RUNS,
    );
  });
});

describe("Property 17: Logs never contain the code or full phone number", () => {
  // Feature: registration-phone-email-verification, Property 17: Logs and responses never contain the code or more than 4 digits of the phone number
  it("keeps the code and phone number out of every log line", async () => {
    const outcomeArb = fc.constantFrom(
      { status: 200, body: { id: "vrf_abc", status: "success" } },
      { status: 200, body: { id: "vrf_abc", status: "blocked", reason: "suspicious" } },
      { status: 200, body: { status: "success" } },
      { status: 200, body: { status: "failure" } },
      { status: 429, body: { code: "too_many_checks" } },
      { status: 429, body: { code: "rate_limited" } },
      { status: 500, body: { code: "boom" } },
    );

    await fc.assert(
      fc.asyncProperty(e164Arb, codeArb, outcomeArb, async (phone, code, outcome) => {
        logSpies.forEach((spy) => spy.mockClear());
        const fetchFake = makeFetch(async () => jsonResponse(outcome.status, outcome.body));
        await createPhoneVerification(phone, fetchFake);
        await checkPhoneVerification(phone, code, fetchFake);

        const logs = capturedLogs();
        expect(logs).not.toContain(phone);
        expect(logs).not.toContain(phone.slice(1));
        expect(logs).not.toContain(code);
      }),
      RUNS,
    );
  });

  it("keeps them out of logs when fetch throws an error carrying them", async () => {
    await fc.assert(
      fc.asyncProperty(e164Arb, codeArb, async (phone, code) => {
        logSpies.forEach((spy) => spy.mockClear());
        const fetchFake = makeFetch(async () => {
          throw new Error(`failed for ${phone} code ${code}`);
        });
        await createPhoneVerification(phone, fetchFake);
        await checkPhoneVerification(phone, code, fetchFake);

        const logs = capturedLogs();
        expect(logs).not.toContain(phone);
        expect(logs).not.toContain(code);
      }),
      RUNS,
    );
  });
});
