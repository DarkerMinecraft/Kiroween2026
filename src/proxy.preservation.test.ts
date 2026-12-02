import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { NextRequest } from "next/server";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

// Preservation tests for role-based auth routing (task 2).
// They pass on unfixed code and must keep passing once the proxy moves to
// src/proxy.ts. Feature: role-based-auth-routing-fix, Property 2.
// **Validates: Requirements 3.1, 3.2, 3.3, 3.8**

const ROOT = path.resolve(__dirname, "..");
const SRC_PROXY = path.join(ROOT, "src", "proxy.ts");
const ROOT_PROXY = path.join(ROOT, "proxy.ts");

type ProxyModule = {
  proxy: (request: NextRequest) => Response;
  config: { matcher: string[] };
};

const loadProxyModule = async (): Promise<ProxyModule> => {
  const file = existsSync(SRC_PROXY) ? SRC_PROXY : ROOT_PROXY;
  return (await import(
    /* @vite-ignore */ pathToFileURL(file).href
  )) as ProxyModule;
};

const SESSION_COOKIE = "better-auth.session_token=fake-token";

const makeRequest = (
  pathname: string,
  options: { session?: boolean; hint?: string } = {},
): NextRequest => {
  const cookies: string[] = [];
  if (options.session) cookies.push(SESSION_COOKIE);
  if (options.hint) cookies.push(`scs_role=${options.hint}`);
  return new NextRequest(`http://localhost:3000${pathname}`, {
    headers: cookies.length ? { cookie: cookies.join("; ") } : {},
  });
};

const redirectTarget = (response: Response): URL | null => {
  const location = response.headers.get("location");
  return location ? new URL(location) : null;
};

const ROLE_PATHS = {
  caregiver: "/caregiver",
  senior: "/senior",
  partner: "/partner",
} as const;
const roles = Object.keys(ROLE_PATHS) as (keyof typeof ROLE_PATHS)[];

const subPath = fc
  .array(fc.stringMatching(/^[a-z0-9-]{1,8}$/), { maxLength: 3 })
  .map((parts) => (parts.length ? `/${parts.join("/")}` : ""));

describe("unauthenticated visitors (Req 3.1, 3.2)", () => {
  it("redirects protected paths to /login?from=<path>", async () => {
    const { proxy } = await loadProxyModule();
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...Object.values(ROLE_PATHS)),
        subPath,
        async (base, rest) => {
          const pathname = `${base}${rest}`;
          const target = redirectTarget(proxy(makeRequest(pathname)));
          expect(target?.pathname).toBe("/login");
          expect(target?.searchParams.get("from")).toBe(pathname);
        },
      ),
    );
  });

  it("lets / and /login render", async () => {
    const { proxy } = await loadProxyModule();
    for (const pathname of ["/", "/login", "/login?mode=signup"]) {
      expect(redirectTarget(proxy(makeRequest(pathname)))).toBeNull();
    }
  });

  it("does not redirect other public paths", async () => {
    const { proxy } = await loadProxyModule();
    await fc.assert(
      fc.asyncProperty(
        fc
          .stringMatching(/^[a-z0-9-]{1,10}$/)
          .filter((s) => !["caregiver", "senior", "partner"].includes(s)),
        async (segment) => {
          expect(
            redirectTarget(proxy(makeRequest(`/${segment}`))),
          ).toBeNull();
        },
      ),
    );
  });
});

describe("own-role dashboard (Req 3.3)", () => {
  it("renders for a signed-in user whose hint matches (or is absent)", async () => {
    const { proxy } = await loadProxyModule();
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...roles),
        fc.boolean(),
        subPath,
        async (role, withHint, rest) => {
          const request = makeRequest(`${ROLE_PATHS[role]}${rest}`, {
            session: true,
            hint: withHint ? role : undefined,
          });
          expect(redirectTarget(proxy(request))).toBeNull();
        },
      ),
    );
  });
});

describe("matcher exclusions (Req 3.8)", () => {
  const toRegExp = (matcher: string) => new RegExp(`^${matcher}$`);

  it("does not match /api/*, _next assets or files with extensions", async () => {
    const { config } = await loadProxyModule();
    const matcher = toRegExp(config.matcher[0]);
    await fc.assert(
      fc.property(
        fc.oneof(
          subPath.map((p) => `/api${p}`),
          fc.constantFrom("/api", "/api/auth/sign-in/email", "/api/cron/x"),
          fc.constantFrom("/_next/static/chunk.js", "/_next/image"),
          fc
            .tuple(
              fc.stringMatching(/^[a-z0-9-]{1,8}$/),
              fc.constantFrom("png", "svg", "ico", "js", "css"),
            )
            .map(([name, ext]) => `/${name}.${ext}`),
          fc.constant("/favicon.ico"),
        ),
        (pathname) => {
          expect(matcher.test(pathname)).toBe(false);
        },
      ),
    );
  });

  it("still matches the app routes", async () => {
    const { config } = await loadProxyModule();
    const matcher = toRegExp(config.matcher[0]);
    for (const pathname of ["/", "/login", "/caregiver", "/senior", "/partner"])
      expect(matcher.test(pathname)).toBe(true);
  });
});
