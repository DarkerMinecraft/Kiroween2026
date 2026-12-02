import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { maskPhoneNumber } from "./mask-phone";

// Feature: caregiver-dashboard-management, Property 4: Masking never reveals more than the last 4 digits
// Validates: Requirements 2.6, 7.8

const RUNS = 100;

const digitsOf = (value: string): string => value.replace(/\D/g, "");

/** Fake phone-like strings with arbitrary formatting characters mixed in. */
const phoneLikeArb = fc
  .array(
    fc.oneof(
      { weight: 6, arbitrary: fc.constantFrom(..."0123456789".split("")) },
      { weight: 2, arbitrary: fc.constantFrom(..." ()-+.x".split("")) },
      { weight: 1, arbitrary: fc.string({ maxLength: 1 }) },
    ),
    { maxLength: 30 },
  )
  .map((chars) => chars.join(""));

describe("Feature: caregiver-dashboard-management, Property 4: Masking never reveals more than the last 4 digits", () => {
  it("output digits are empty or exactly the last 4 input digits", () => {
    fc.assert(
      fc.property(phoneLikeArb, (input) => {
        const inputDigits = digitsOf(input);
        const outputDigits = digitsOf(maskPhoneNumber(input));

        if (inputDigits.length <= 4) expect(outputDigits).toBe("");
        else expect(outputDigits).toBe(inputDigits.slice(-4));
        expect(outputDigits.length).toBeLessThanOrEqual(4);
      }),
      { numRuns: RUNS },
    );
  });

  it("long numbers mask to bullets plus only the last 4 digits", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 5, maxLength: 15 }),
        (digitList) => {
          const masked = maskPhoneNumber(`+${digitList.join("")}`);
          expect(masked).toBe(`••••${digitList.slice(-4).join("")}`);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it("fully masks short and empty inputs", () => {
    expect(maskPhoneNumber("")).toBe("••••");
    expect(maskPhoneNumber("555")).toBe("••••");
  });
});
