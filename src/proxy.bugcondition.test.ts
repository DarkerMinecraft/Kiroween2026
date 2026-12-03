import { NextRequest } from "next/server";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "./proxy";

// Bug condition exploration (add-senior-redirect-fix, task 1, part b).
// A redirect for a request whose `request.url` host is 0.0.0.0 must use the
// client host (Host header), else the configured base URL, never 0.0.0.0.
// On UNFIXED code these tests FAIL.
// Feature: add-senior-redirect-fix, Property 2.
// **Validates: Requirements 2.3**

const FAKE_BASE_URL = "http://app.example.test:4000";

afterEach(() => {
  vi.unstubAllEnvs();
});

const makeBoundRequest = (
  pathname: string,
  host: string | null,
): NextRequest =>
  new NextRequest(`http://0.0.0.0:3000${pathname}`, {
    headers: host === null ? {} : { host },
  });

describe("proxy redirect host on a 0.0.0.0 bind", () => {
  it("signed-out /caregiver with Host localhost:3000 redirects to localhost:3000", () => {
    const response = proxy(makeBoundRequest("/caregiver", "localhost:3000"));
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.host).toBe("localhost:3000");
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("from")).toBe("/caregiver");
  });

  it("never redirects to 0.0.0.0 for any client host and protected path", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("/caregiver", "/senior", "/partner"),
        fc.constantFrom("localhost", "192.168.1.20", "app.example.test"),
        fc.integer({ min: 1024, max: 65535 }),
        (pathname, hostname, port) => {
          const host = `${hostname}:${port}`;
          const response = proxy(makeBoundRequest(pathname, host));
          const location = new URL(response.headers.get("location") ?? "");
          expect(location.hostname).not.toBe("0.0.0.0");
          expect(location.host).toBe(host);
        },
      ),
      { numRuns: 25 },
    );
  });

  it("with no Host header falls back to BETTER_AUTH_URL", () => {
    vi.stubEnv("BETTER_AUTH_URL", FAKE_BASE_URL);
    const response = proxy(makeBoundRequest("/caregiver", null));
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.hostname).not.toBe("0.0.0.0");
    expect(location.host).toBe(new URL(FAKE_BASE_URL).host);
  });
});
