import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { NextRequest } from "next/server";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

// Bug condition exploration for role-based auth routing (task 1).
// These tests encode the EXPECTED behavior and are meant to FAIL on unfixed
// code. Feature: role-based-auth-routing-fix, Property 1.
// All values are fake.

const ROOT = path.resolve(__dirname, "..");
const SRC_PROXY = path.join(ROOT, "src", "proxy.ts");
const ROOT_PROXY = path.join(ROOT, "proxy.ts");

type ProxyFn = (request: NextRequest) => Response;

/** Loads whichever proxy file exists (src first), so the test survives the move. */
const loadProxy = async (): Promise<ProxyFn> => {
  const file = existsSync(SRC_PROXY) ? SRC_PROXY : ROOT_PROXY;
  const mod = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as {
    proxy: ProxyFn;
  };
  return mod.proxy;
};

const SESSION_COOKIE = "better-auth.session_token=fake-token";

const makeRequest = (
  pathname: string,
  hint?: string,
  init: { method?: string; headers?: Record<string, string> } = {},
): NextRequest => {
  const cookie = hint ? `${SESSION_COOKIE}; scs_role=${hint}` : SESSION_COOKIE;
  return new NextRequest(`http://localhost:3000${pathname}`, {
    method: init.method ?? "GET",
    headers: { cookie, ...init.headers },
  });
};

/** Returns the redirect target path, or null when the request passes through. */
const redirectPath = (response: Response): string | null => {
  const location = response.headers.get("location");
  return location ? new URL(location).pathname : null;
};

const ROLE_DASHBOARDS = {
  caregiver: "/caregiver",
  senior: "/senior",
  partner: "/partner",
} as const;

describe("proxy location (Req 1.2, 1.3)", () => {
  it("lives at src/proxy.ts so Next.js loads it with the src/ app layout", () => {
    expect(existsSync(SRC_PROXY)).toBe(true);
  });
});

describe("signed-in visitors on public pages (Req 1.2, 1.3, 1.4)", () => {
  it("sends a signed-in user with no hint to the resolver, not a guessed dashboard", async () => {
    const proxy = await loadProxy();
    await fc.assert(
      fc.asyncProperty(fc.constantFrom("/", "/login"), async (pathname) => {
        // Unfixed: falls back to /caregiver, wrong for Senior and Partner.
        expect(redirectPath(proxy(makeRequest(pathname)))).toBe("/post-auth");
      }),
    );
  });

  it("never treats a forged hint as a destination", async () => {
    const proxy = await loadProxy();
    const forged = fc
      .string({ minLength: 1, maxLength: 12 })
      .filter((v) => !(v in ROLE_DASHBOARDS))
      .filter((v) => /^[A-Za-z0-9_-]+$/.test(v));
    await fc.assert(
      fc.asyncProperty(
        forged,
        fc.constantFrom("/", "/login"),
        async (hint, pathname) => {
          expect(redirectPath(proxy(makeRequest(pathname, hint)))).toBe(
            "/post-auth",
          );
        },
      ),
    );
  });
});

describe("cross-role dashboard requests (Req 1.5)", () => {
  it("redirects a signed-in user whose hint names another role away from that dashboard", async () => {
    const proxy = await loadProxy();
    const roles = Object.keys(ROLE_DASHBOARDS) as (keyof typeof ROLE_DASHBOARDS)[];
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...roles),
        fc.constantFrom(...roles),
        async (hint, requested) => {
          fc.pre(hint !== requested);
          // Unfixed: the proxy lets the request through (null).
          expect(
            redirectPath(proxy(makeRequest(ROLE_DASHBOARDS[requested], hint))),
          ).toBe("/post-auth");
        },
      ),
    );
  });
});
