import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HERO_PARAGRAPH, HeroSection } from "@/components/landing/hero-section";
import {
  HOW_IT_WORKS_STEPS,
  HowItWorksSection,
} from "@/components/landing/how-it-works-section";
import { SOLUTION_ITEMS, SolutionSection } from "@/components/landing/solution-section";
import { FinalCtaSection } from "@/components/landing/final-cta-section";
import { ProblemSection } from "@/components/landing/problem-section";

// jsdom is not installed (and no new dependencies are allowed), so sections
// are rendered to static markup in the Node environment.

/** Counts whitespace-separated words in `text`. */
const countWords = (text: string): number =>
  text.trim().split(/\s+/).filter(Boolean).length;

/** Counts matches of a global `pattern` in `html`. */
const count = (html: string, pattern: RegExp): number =>
  (html.match(pattern) ?? []).length;

describe("static section content", () => {
  it("hero paragraph has at most 40 words (Req 2.3)", () => {
    expect(countWords(HERO_PARAGRAPH)).toBeGreaterThan(0);
    expect(countWords(HERO_PARAGRAPH)).toBeLessThanOrEqual(40);
  });

  it("solution section has 3 to 4 items with titles and descriptions of at most 30 words (Req 4.5)", () => {
    expect(SOLUTION_ITEMS.length).toBeGreaterThanOrEqual(3);
    expect(SOLUTION_ITEMS.length).toBeLessThanOrEqual(4);
    for (const item of SOLUTION_ITEMS) {
      expect(item.title.trim()).not.toBe("");
      expect(countWords(item.description)).toBeGreaterThan(0);
      expect(countWords(item.description)).toBeLessThanOrEqual(30);
    }
  });

  it("solution section names all four call classifications (Req 4.2)", () => {
    const text = SOLUTION_ITEMS.map((item) => item.description).join(" ");
    for (const name of ["Known", "Allowed", "Spam", "Fraud"]) {
      expect(text).toContain(name);
    }
  });

  it("how-it-works has 3 to 4 steps with titles and descriptions of at most 25 words (Req 5.1, 5.3)", () => {
    expect(HOW_IT_WORKS_STEPS.length).toBeGreaterThanOrEqual(3);
    expect(HOW_IT_WORKS_STEPS.length).toBeLessThanOrEqual(4);
    for (const step of HOW_IT_WORKS_STEPS) {
      expect(step.title.trim()).not.toBe("");
      expect(countWords(step.description)).toBeGreaterThan(0);
      expect(countWords(step.description)).toBeLessThanOrEqual(25);
    }
  });

  it("how-it-works renders an ordered list with one item per step (Req 5.4)", () => {
    const html = renderToStaticMarkup(createElement(HowItWorksSection));
    expect(count(html, /<ol[\s>]/g)).toBe(1);
    expect(count(html, /<li[\s>]/g)).toBe(HOW_IT_WORKS_STEPS.length);
  });

  it("renders one h1 in the hero and one h2 in each other section (Req 1.3)", () => {
    const hero = renderToStaticMarkup(
      createElement(HeroSection, { dashboardPath: undefined }),
    );
    expect(count(hero, /<h1[\s>]/g)).toBe(1);
    expect(count(hero, /<h2[\s>]/g)).toBe(0);

    const others = [
      renderToStaticMarkup(createElement(ProblemSection)),
      renderToStaticMarkup(createElement(SolutionSection)),
      renderToStaticMarkup(createElement(HowItWorksSection)),
      renderToStaticMarkup(
        createElement(FinalCtaSection, { dashboardPath: undefined }),
      ),
    ];
    for (const html of others) {
      expect(count(html, /<h1[\s>]/g)).toBe(0);
      expect(count(html, /<h2[\s>]/g)).toBe(1);
    }
  });

  it("final CTA has exactly one small Partner mention linking to /login (Req 8.1, 8.2, 8.3)", () => {
    const html = renderToStaticMarkup(
      createElement(FinalCtaSection, { dashboardPath: "/caregiver" }),
    );
    expect(count(html, /partner/gi)).toBe(1);
    // Attribute order in the markup is `class` then `href`.
    expect(html).toMatch(
      /<p class="[^"]*text-xs[^"]*">[^<]*<a [^>]*href="\/login"[^>]*>[^<]*[Pp]artner/,
    );
  });

  it("hero, problem and how-it-works contain no Partner content (Req 8.4)", () => {
    const html = [
      renderToStaticMarkup(createElement(HeroSection, { dashboardPath: undefined })),
      renderToStaticMarkup(createElement(ProblemSection)),
      renderToStaticMarkup(createElement(HowItWorksSection)),
    ].join("");
    expect(html).not.toMatch(/partner/i);
  });
});
