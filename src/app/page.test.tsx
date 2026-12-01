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

/** Collects the `dashboardPath` prop of each landing section that receives one. */
const collectCtaProps = async (): Promise<CtaProps[]> => {
  const tree = (await Home()) as ReactElement<{ children?: ReactNode }>;
  const children = Array.isArray(tree.props.children)
    ? (tree.props.children as ReactNode[])
    : [tree.props.children];
  return children
    .filter(isValidElement)
    .map((child) => child.props as Partial<CtaProps>)
    .filter((props): props is CtaProps => "dashboardPath" in props);
};

const renderPageMarkup = async (): Promise<string> =>
  renderToStaticMarkup((await Home()) as ReactElement);

const countOccurrences = (haystack: string, needle: string): number =>
  haystack.split(needle).length - 1;

beforeEach(() => {
  getSession.mockReset();
  resolveRole.mockReset();
});

// Feature: landing-page, Property 2: Resolved role always maps to the matching
// dashboard path
describe("Home page property", () => {
  it("passes the role's dashboard path (or undefined) to both SessionCta instances", async () => {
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
            ctaProps.length === 2 &&
            ctaProps[0].dashboardPath === expected &&
            ctaProps[1].dashboardPath === expected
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
    await Home();
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(resolveRole).toHaveBeenCalledTimes(1);
    expect(resolveRole).toHaveBeenCalledWith("user-1");

    arrange({ kind: "signed-out" }, "user-1");
    await Home();
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(resolveRole).not.toHaveBeenCalled();
  });

  it("renders sign-in and sign-up links twice when signed out", async () => {
    // Validates: Requirement 7.3
    arrange({ kind: "signed-out" }, "user-1");
    const html = await renderPageMarkup();
    expect(countOccurrences(html, 'href="/login?mode=signup"')).toBe(2);
    expect(countOccurrences(html, "Go to your dashboard")).toBe(0);
  });

  it("renders sign-in and sign-up links when signed in without a resolved role", async () => {
    // Validates: Requirement 7.4
    arrange({ kind: "unresolved" }, "user-1");
    const html = await renderPageMarkup();
    expect(countOccurrences(html, 'href="/login?mode=signup"')).toBe(2);
    expect(countOccurrences(html, "Go to your dashboard")).toBe(0);
  });

  it.each([
    [ROLES.caregiver, "/caregiver"],
    [ROLES.senior, "/senior"],
    [ROLES.partner, "/partner"],
  ] as const)("renders the %s dashboard link twice and no signup link", async (role, path) => {
    // Validates: Requirements 7.1, 7.2
    arrange({ kind: "role", role }, "user-1");
    const html = await renderPageMarkup();
    expect(countOccurrences(html, `href="${path}"`)).toBe(2);
    expect(countOccurrences(html, "Go to your dashboard")).toBe(2);
    expect(html).not.toContain("mode=signup");
  });
});
