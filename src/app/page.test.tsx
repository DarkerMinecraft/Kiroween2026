import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ROLES } from "@/lib/constants";

// jsdom is not installed (and no new dependencies are allowed), so the page is
// invoked as an async function and its element tree is inspected / rendered to
// static markup in the Node environment.

const getSession = vi.fn();
const resolveRole = vi.fn();

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: { getSession: (...args: unknown[]) => getSession(...args) },
  },
}));

vi.mock("@/lib/authz", () => ({
  resolveRole: (...args: unknown[]) => resolveRole(...args),
}));

import Home from "@/app/page";
import { STATISTICS } from "@/components/landing/statistics";

interface CtaProps {
  readonly dashboardPath: string | undefined;
}

const DASHBOARD_PATH_BY_ROLE = {
  [ROLES.caregiver]: "/caregiver",
  [ROLES.senior]: "/senior",
  [ROLES.partner]: "/partner",
} as const;

type Scenario =
  | { readonly kind: "signed-out" }
  | { readonly kind: "role"; readonly role: keyof typeof DASHBOARD_PATH_BY_ROLE }
  | { readonly kind: "unresolved" };

const scenarioArb: fc.Arbitrary<Scenario> = fc.oneof(
  fc.constant<Scenario>({ kind: "signed-out" }),
  fc.constant<Scenario>({ kind: "unresolved" }),
  fc
    .constantFrom(ROLES.caregiver, ROLES.senior, ROLES.partner)
    .map((role): Scenario => ({ kind: "role", role })),
);

const expectedPath = (scenario: Scenario): string | undefined =>
  scenario.kind === "role" ? DASHBOARD_PATH_BY_ROLE[scenario.role] : undefined;

/** Configures the mocked session and role lookup for one scenario. */
const arrange = (scenario: Scenario, userId: string) => {
  getSession.mockReset();
  resolveRole.mockReset();
  if (scenario.kind === "signed-out") {
    getSession.mockResolvedValue(null);
    return;
  }
  getSession.mockResolvedValue({ user: { id: userId } });
  resolveRole.mockResolvedValue(scenario.kind === "role" ? scenario.role : null);
};

/** Walks an element tree and collects every `dashboardPath` prop, in order. */
const gatherCtaProps = (node: ReactNode, found: CtaProps[] = []): CtaProps[] => {
  if (Array.isArray(node)) {
    node.forEach((child) => gatherCtaProps(child as ReactNode, found));
  } else if (isValidElement(node)) {
    const props = node.props as Partial<CtaProps> & { children?: ReactNode };
    if ("dashboardPath" in props) found.push(props as CtaProps);
    gatherCtaProps(props.children, found);
  }
  return found;
};

/** Collects the `dashboardPath` prop of each landing section that receives one. */
const collectCtaProps = async (): Promise<CtaProps[]> =>
  gatherCtaProps((await Home({ searchParams: Promise.resolve({}) })) as ReactElement);

const renderPageMarkup = async (): Promise<string> =>
  renderToStaticMarkup((await Home({ searchParams: Promise.resolve({}) })) as ReactElement);

const countOccurrences = (haystack: string, needle: string): number =>
  haystack.split(needle).length - 1;

beforeEach(() => {
  getSession.mockReset();
  resolveRole.mockReset();
});

// Feature: landing-page, Property 2: Resolved role always maps to the matching
// dashboard path
describe("Home page property", () => {
  it("passes the role's dashboard path (or undefined) to the nav, hero and final CTA", async () => {
    // **Validates: Requirements 7.1, 7.4, 7.5**
    await fc.assert(
      fc.asyncProperty(
        scenarioArb,
        fc.string({ minLength: 1, maxLength: 20 }),
        async (scenario, userId) => {
          arrange(scenario, userId);

          const ctaProps = await collectCtaProps();
          const expected = expectedPath(scenario);

          return (
            ctaProps.length === 3 &&
            ctaProps.every((props) => props.dashboardPath === expected)
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("Home page unit tests", () => {
  it("resolves the session once and resolves the role only when signed in", async () => {
    // Validates: Requirement 7.5
    arrange({ kind: "role", role: ROLES.senior }, "user-1");
    await Home({ searchParams: Promise.resolve({}) });
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(resolveRole).toHaveBeenCalledTimes(1);
    expect(resolveRole).toHaveBeenCalledWith("user-1");

    arrange({ kind: "signed-out" }, "user-1");
    await Home({ searchParams: Promise.resolve({}) });
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(resolveRole).not.toHaveBeenCalled();
  });

  it("renders sign-up links in the nav, hero and final CTA when signed out", async () => {
    // Validates: Requirement 7.3
    arrange({ kind: "signed-out" }, "user-1");
    const html = await renderPageMarkup();
    expect(countOccurrences(html, 'href="/login?mode=signup"')).toBe(3);
    expect(countOccurrences(html, "Go to your dashboard")).toBe(0);
  });

  it("renders sign-in and sign-up links when signed in without a resolved role", async () => {
    // Validates: Requirement 7.4
    arrange({ kind: "unresolved" }, "user-1");
    const html = await renderPageMarkup();
    expect(countOccurrences(html, 'href="/login?mode=signup"')).toBe(3);
    expect(countOccurrences(html, "Go to your dashboard")).toBe(0);
  });

  it.each([
    [ROLES.caregiver, "/caregiver"],
    [ROLES.senior, "/senior"],
    [ROLES.partner, "/partner"],
  ] as const)("renders the %s dashboard link in the nav, hero and final CTA and no signup link", async (role, path) => {
    // Validates: Requirements 7.1, 7.2
    arrange({ kind: "role", role }, "user-1");
    const html = await renderPageMarkup();
    expect(countOccurrences(html, `href="${path}"`)).toBe(3);
    expect(countOccurrences(html, "Go to your dashboard")).toBe(3);
    expect(html).not.toContain("mode=signup");
  });
});

describe("Home page content", () => {
  it("renders the new brand copy and every STATISTICS source link", async () => {
    arrange({ kind: "signed-out" }, "user-1");
    const html = await renderPageMarkup();
    expect(html).toContain("Every call to Mom goes through");
    expect(html).toContain("Operator here.");
    for (const stat of STATISTICS) {
      expect(html).toContain(stat.value);
      expect(html).toContain(`href="${stat.sourceUrl}"`);
    }
  });

  it("never shows a full phone number (only masked digits)", async () => {
    arrange({ kind: "signed-out" }, "user-1");
    const html = await renderPageMarkup();
    expect(html).not.toMatch(/\(\d{3}\)\s?\d{3}[-\s]\d{4}/);
    expect(html).not.toMatch(/\+\d{10,}/);
  });
});
