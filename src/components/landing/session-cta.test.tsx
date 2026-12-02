import { renderToStaticMarkup } from "react-dom/server";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { SessionCta, type SessionCtaVariant } from "@/components/landing/session-cta";

// jsdom is not installed (and no new dependencies are allowed), so the
// component is rendered to static markup in the Node environment instead.

interface RenderedLink {
  readonly href: string;
  readonly text: string;
}

const renderLinks = (
  dashboardPath: string | undefined,
  variant: SessionCtaVariant = "nav",
): RenderedLink[] => {
  const html = renderToStaticMarkup(
    <SessionCta dashboardPath={dashboardPath} variant={variant} />,
  );
  return [...html.matchAll(/<a\s[^>]*?href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map(
    (match) => ({
      href: match[1].replaceAll("&amp;", "&"),
      text: match[2].replace(/<[^>]*>/g, ""),
    }),
  );
};

// Feature: landing-page, Property 1: Session CTA renders the dashboard link
// exactly when a dashboard path resolves
describe("SessionCta property", () => {
  it("renders only the dashboard link for a defined path, and only the auth links for undefined", () => {
    // **Validates: Requirements 7.1, 7.2, 7.3, 7.4**
    const dashboardPathArb = fc.oneof(
      fc.constant<string | undefined>(undefined),
      fc
        .stringMatching(/^\/[a-z][a-z0-9-]{0,19}$/)
        .map((path): string | undefined => path),
    );

    fc.assert(
      fc.property(dashboardPathArb, (dashboardPath) => {
        const links = renderLinks(dashboardPath);
        const hrefs = links.map((link) => link.href);

        if (dashboardPath === undefined) {
          return (
            links.length === 2 &&
            hrefs.includes("/login") &&
            hrefs.includes("/login?mode=signup") &&
            !links.some((link) => link.text === "Go to your dashboard")
          );
        }

        return (
          links.length === 1 &&
          links[0].href === dashboardPath &&
          links[0].text === "Go to your dashboard" &&
          !hrefs.includes("/login") &&
          !hrefs.includes("/login?mode=signup")
        );
      }),
      { numRuns: 100 },
    );
  });
});

describe("SessionCta unit tests", () => {
  it.each(["/caregiver", "/senior", "/partner"])(
    "renders only the dashboard link for %s",
    (path) => {
      // Validates: Requirements 7.1, 7.2, 7.3
      expect(renderLinks(path)).toEqual([
        { href: path, text: "Go to your dashboard" },
      ]);
    },
  );

  it("renders both auth links and no dashboard link when the path is undefined", () => {
    // Validates: Requirement 7.4
    expect(renderLinks(undefined, "nav")).toEqual([
      { href: "/login", text: "Sign in" },
      { href: "/login?mode=signup", text: "Set up Mabel" },
    ]);
    expect(renderLinks(undefined, "final")).toEqual([
      { href: "/login?mode=signup", text: "Set up Mabel" },
      { href: "/login", text: "Sign in" },
    ]);
  });

  it("leaves sign-in to the header in the hero variant", () => {
    expect(renderLinks(undefined, "hero")).toEqual([
      { href: "/login?mode=signup", text: "Set up Mabel" },
    ]);
  });
});
