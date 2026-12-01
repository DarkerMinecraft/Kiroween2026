import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { STATISTICS } from "./statistics";

describe("STATISTICS", () => {
  /**
   * Property 3: Statistic population satisfies the approved-source count and coverage invariant
   * **Validates: Requirements 3.1, 3.5**
   */
  it("has 2 to 4 entries including at least one FTC and one FBI IC3 source", () => {
    fc.assert(
      fc.property(fc.constant(STATISTICS), (statistics) => {
        const sources = statistics.map((statistic) => statistic.source);
        return (
          statistics.length >= 2 &&
          statistics.length <= 4 &&
          sources.includes("FTC") &&
          sources.includes("FBI IC3")
        );
      }),
    );
  });

  it("has unique, non-empty ids", () => {
    const ids = STATISTICS.map((statistic) => statistic.id);
    expect(ids.every((id) => id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has a well-formed https sourceUrl and a non-empty period on every entry", () => {
    fc.assert(
      fc.property(fc.constantFrom(...STATISTICS), (statistic) => {
        const url = new URL(statistic.sourceUrl);
        return url.protocol === "https:" && statistic.period.trim().length > 0;
      }),
    );
  });
});
