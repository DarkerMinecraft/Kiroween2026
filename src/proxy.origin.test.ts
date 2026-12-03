import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveRedirectOrigin } from "./proxy";

// Unit tests for resolveRedirectOrigin precedence (add-senior-redirect-fix).
// All values are fake.

const BASE = "http://app.example.test:4000";

const makeRequest = (
  url: string,
  headers: Record<string, string> = {},
): NextRequest => new NextRequest(url, { headers });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveRedirectOrigin", () => {
  it("prefers x-forwarded-proto and x-forwarded-host over Host", () => {
    vi.stubEnv("BETTER_AUTH_URL", BASE);
    const request = makeRequest("http://0.0.0.0:3000/caregiver", {
      "x-forwarded-proto": "https",
      "x-forwarded-host": "public.example.test",
      host: "localhost:3000",
    });
    expect(resolveRedirectOrigin(request)).toBe("https://public.example.test");
  });

  it("uses the first value of comma-separated forwarded headers", () => {
    const request = makeRequest("http://0.0.0.0:3000/", {
      "x-forwarded-proto": "https, http",
      "x-forwarded-host": "a.example.test, b.example.test",
    });
    expect(resolveRedirectOrigin(request)).toBe("https://a.example.test");
  });

  it("uses the request protocol when x-forwarded-proto is absent", () => {
    const request = makeRequest("http://0.0.0.0:3000/", {
      "x-forwarded-host": "public.example.test",
    });
    expect(resolveRedirectOrigin(request)).toBe("http://public.example.test");
  });

  it("falls back to the Host header with the request protocol", () => {
    vi.stubEnv("BETTER_AUTH_URL", BASE);
    const request = makeRequest("http://0.0.0.0:3000/", {
      host: "localhost:3000",
    });
    expect(resolveRedirectOrigin(request)).toBe("http://localhost:3000");
  });

  it("falls back to BETTER_AUTH_URL, then APP_BASE_URL, without headers", () => {
    vi.stubEnv("BETTER_AUTH_URL", BASE);
    vi.stubEnv("APP_BASE_URL", "http://other.example.test");
    expect(resolveRedirectOrigin(makeRequest("http://0.0.0.0:3000/"))).toBe(BASE);

    vi.stubEnv("BETTER_AUTH_URL", "");
    expect(resolveRedirectOrigin(makeRequest("http://0.0.0.0:3000/"))).toBe(
      "http://other.example.test",
    );
  });

  it("replaces a 0.0.0.0 or [::] host with the configured base URL", () => {
    vi.stubEnv("BETTER_AUTH_URL", BASE);
    expect(
      resolveRedirectOrigin(
        makeRequest("http://0.0.0.0:3000/", { host: "0.0.0.0:3000" }),
      ),
    ).toBe(BASE);
    expect(
      resolveRedirectOrigin(
        makeRequest("http://localhost:3000/", { "x-forwarded-host": "[::]:3000" }),
      ),
    ).toBe(BASE);
  });

  it("keeps a 0.0.0.0 host only when no base URL is configured", () => {
    vi.stubEnv("BETTER_AUTH_URL", "");
    vi.stubEnv("APP_BASE_URL", "");
    const request = makeRequest("http://0.0.0.0:3000/", { host: "0.0.0.0:3000" });
    expect(resolveRedirectOrigin(request)).toBe("http://0.0.0.0:3000");
  });
});
