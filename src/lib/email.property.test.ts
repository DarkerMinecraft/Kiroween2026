import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { sendEmail, type FetchLike, type SendEmailInput } from "@/lib/email";

const input: SendEmailInput = {
  to: "someone@example.test",
  subject: "Subject",
  html: "<p>hi</p>",
  text: "hi",
};

const fakeKey = fc.stringMatching(/^[a-z0-9]{16,32}$/).map((s) => `re_fake_${s}`);
const fakeFrom = fc.stringMatching(/^[a-z]{8,16}$/).map((s) => `${s}@sender-fake.test`);

describe("sendEmail properties", () => {
  const saved = {
    key: process.env.RESEND_API_KEY,
    from: process.env.RESEND_FROM_EMAIL,
  };
  let logged: string[];

  beforeEach(() => {
    logged = [];
    for (const method of ["error", "warn", "log", "info"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map((a) => String(a)).join(" "));
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (saved.key === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = saved.key;
    if (saved.from === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = saved.from;
  });

  // Feature: registration-phone-email-verification, Property 8: A Resend failure never changes the Account and never leaks the API key
  // **Validates: Requirements 2.8, 8.2**
  it("Property 8: provider failure returns send_failed and leaks neither key nor from address", async () => {
    const failure = fc.oneof(
      fc.integer({ min: 400, max: 599 }).map((status) => ({ kind: "status" as const, status })),
      fc.constantFrom("TimeoutError", "AbortError", "TypeError", "Error").map((name) => ({
        kind: "throw" as const,
        name,
      })),
    );
    await fc.assert(
      fc.asyncProperty(fakeKey, fakeFrom, failure, async (key, from, fail) => {
        process.env.RESEND_API_KEY = key;
        process.env.RESEND_FROM_EMAIL = from;
        logged.length = 0;
        const fetchImpl = (async () => {
          if (fail.kind === "throw") {
            const err = new Error(`boom ${key} ${from}`);
            err.name = fail.name;
            throw err;
          }
          return new Response(`error body ${key} ${from}`, { status: fail.status });
        }) as FetchLike;

        const result = await sendEmail(input, fetchImpl);

        expect(result).toEqual({ ok: false, reason: "send_failed" });
        const serialized = JSON.stringify(result);
        expect(serialized).not.toContain(key);
        expect(serialized).not.toContain(from);
        for (const line of logged) {
          expect(line).not.toContain(key);
          expect(line).not.toContain(from);
          expect(line).not.toContain(input.to);
        }
      }),
      { numRuns: 100 },
    );
  });

  // Feature: registration-phone-email-verification, Property 31: Missing email configuration fails closed without a network call
  // **Validates: Requirements 2.2, 8.2**
  it("Property 31: any unset subset of config returns config_missing with no fetch", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({ keySet: fc.boolean(), fromSet: fc.boolean() }).filter((s) => !s.keySet || !s.fromSet),
        fakeKey,
        fakeFrom,
        fc.constantFrom<"unset" | "empty">("unset", "empty"),
        async ({ keySet, fromSet }, key, from, mode) => {
          const apply = (name: string, isSet: boolean, value: string) => {
            if (isSet) process.env[name] = value;
            else if (mode === "empty") process.env[name] = "";
            else delete process.env[name];
          };
          apply("RESEND_API_KEY", keySet, key);
          apply("RESEND_FROM_EMAIL", fromSet, from);
          const fetchImpl = vi.fn();

          const result = await sendEmail(input, fetchImpl as unknown as FetchLike);

          const missing = [
            ...(keySet ? [] : ["RESEND_API_KEY"]),
            ...(fromSet ? [] : ["RESEND_FROM_EMAIL"]),
          ];
          expect(fetchImpl).not.toHaveBeenCalled();
          expect(result.ok).toBe(false);
          if (!result.ok && result.reason === "config_missing") {
            expect(missing).toContain(result.variable);
          } else {
            throw new Error("expected config_missing");
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it("sends successfully with fake config", async () => {
    process.env.RESEND_API_KEY = "re_fake_abcdefgh12345678";
    process.env.RESEND_FROM_EMAIL = "noreply@sender-fake.test";
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await sendEmail(input, fetchImpl as unknown as FetchLike)).toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
