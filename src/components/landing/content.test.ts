import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HERO_PARAGRAPH, HeroSection } from "@/components/landing/hero-section";
import {
  HOW_IT_WORKS_STEPS,
  HowItWorksSection,
} from "@/components/landing/how-it-works-section";
import { SolutionSection } from "@/components/landing/solution-section";
import { SCENARIOS } from "@/components/landing/scenarios";
import { FamiliesSection } from "@/components/landing/families-section";
import { FaqSection } from "@/components/landing/faq-section";
import { FinalCtaSection } from "@/components/landing/final-cta-section";
import { ProblemSection } from "@/components/landing/problem-section";
import { STATISTICS } from "@/components/landing/statistics";

// jsdom is not installed (and no new dependencies are allowed), so sections
// are rendered to static markup in the Node environment.

const countWords = (text: string): number =>
  text.trim().split(/\s+/).filter(Boolean).length;

const count = (html: string, pattern: RegExp): number =>
  (html.match(pattern) ?? []).length;

describe("static section content", () => {
  it("hero paragraph has at most 40 words", () => {
    expect(countWords(HERO_PARAGRAPH)).toBeGreaterThan(0);
    expect(countWords(HERO_PARAGRAPH)).toBeLessThanOrEqual(40);
  });

  it("how-it-works has 3 steps with titles and short descriptions", () => {
    expect(HOW_IT_WORKS_STEPS).toHaveLength(3);
    for (const step of HOW_IT_WORKS_STEPS) {
      expect(step.title.trim()).not.toBe("");
      expect(countWords(step.description)).toBeLessThanOrEqual(35);
    }
  });

  it("how-it-works renders an ordered list with one item per step", () => {
    const html = renderToStaticMarkup(createElement(HowItWorksSection));
    expect(count(html, /<ol[\s>]/g)).toBe(1);
    expect(count(html, /<li[\s>]/g)).toBe(HOW_IT_WORKS_STEPS.length);
  });

  it("stats band renders every STATISTICS entry with its source link", () => {
    const html = renderToStaticMarkup(createElement(ProblemSection));
    for (const stat of STATISTICS) {
      expect(html).toContain(stat.value);
      expect(html).toContain(`href="${stat.sourceUrl}"`);
      expect(html).toContain(`${stat.source}, ${stat.period}`);
    }
  });

  it("renders one h1 in the hero and one h2 in each other section", () => {
    const hero = renderToStaticMarkup(
      createElement(HeroSection, { dashboardPath: undefined }),
    );
    expect(count(hero, /<h1[\s>]/g)).toBe(1);
    expect(count(hero, /<h2[\s>]/g)).toBe(0);

    const others = [
      createElement(ProblemSection),
      createElement(HowItWorksSection),
      createElement(SolutionSection),
      createElement(FamiliesSection),
      createElement(FaqSection),
      createElement(FinalCtaSection, { dashboardPath: undefined }),
    ].map((element) => renderToStaticMarkup(element));
    for (const html of others) {
      expect(count(html, /<h1[\s>]/g)).toBe(0);
      expect(count(html, /<h2[\s>]/g)).toBe(1);
    }
  });

  it("final CTA has exactly one small partner link to /login", () => {
    const html = renderToStaticMarkup(
      createElement(FinalCtaSection, { dashboardPath: "/caregiver" }),
    );
    expect(count(html, /partner/gi)).toBe(1);
    expect(html).toMatch(/<a [^>]*href="\/login"[^>]*>Sign in as a partner/);
  });

  it("hero, stats and how-it-works contain no partner content", () => {
    const html = [
      renderToStaticMarkup(createElement(HeroSection, { dashboardPath: undefined })),
      renderToStaticMarkup(createElement(ProblemSection)),
      renderToStaticMarkup(createElement(HowItWorksSection)),
    ].join("");
    expect(html).not.toMatch(/partner/i);
  });

  it("families preview masks phone numbers to the last 4 digits", () => {
    const html = renderToStaticMarkup(createElement(FamiliesSection));
    expect(html).toContain("(202) ••• 0199");
    expect(html).not.toMatch(/\(\d{3}\)\s?\d{3}[-\s]\d{4}/);
  });
});

describe("scenario picker", () => {
  it("starts on the first scenario with matching tab and panel semantics", () => {
    const html = renderToStaticMarkup(createElement(SolutionSection));
    expect(count(html, /role="tab"/g)).toBe(SCENARIOS.length);
    expect(count(html, /aria-selected="true"/g)).toBe(1);
    expect(html).toContain(`id="scenario-tab-${SCENARIOS[0].id}"`);
    expect(html).toContain(`aria-labelledby="scenario-tab-${SCENARIOS[0].id}"`);
    expect(html).toContain("Operator here.");
    // React escapes apostrophes in static markup, so compare a distinctive phrase.
    expect(html).toContain("grandchild-in-trouble scam");
    expect(html).not.toContain("Medicare won");
  });

  it("gives every scenario a whisper, scheme, tell and advice", () => {
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(4);
    for (const s of SCENARIOS) {
      for (const field of [s.caller, s.whisper, s.scheme, s.tell, s.advice]) {
        expect(field.trim()).not.toBe("");
      }
    }
  });
});
