import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";
import { SiteFooter } from "@/components/landing/site-footer";
import { findLegalPlaceholders, formatLegalDate } from "@/lib/legal";

describe("legal pages", () => {
  it("renders the privacy policy with the rights and retention sections", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    expect(html).toContain('id="your-rights"');
    expect(html).toContain('id="retention"');
    expect(html).toContain("Virginia Consumer");
    expect(html).toContain("California");
    expect(html).not.toContain("GDPR");
  });

  it("describes screening and connecting calls, not forwarding", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    expect(html).toContain("calls to the public number are no longer connected to");
    expect(html.toLowerCase()).not.toContain("call forwarding");
  });

  it("renders the terms with consent, cancellation and withdrawal sections", () => {
    const html = renderToStaticMarkup(createElement(TermsPage));
    expect(html).toContain('id="consent"');
    expect(html).toContain('id="plans"');
    expect(html).toContain("Commonwealth of Virginia");
    expect(html).not.toContain("GDPR");
  });

  it("links to both documents from the footer", () => {
    const html = renderToStaticMarkup(createElement(SiteFooter));
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
  });

  it("formats the update date in UTC", () => {
    expect(formatLegalDate("2026-12-02")).toBe("December 2, 2026");
  });

  it("has no placeholders left to fill in", () => {
    expect(findLegalPlaceholders()).toEqual([]);
  });
});
