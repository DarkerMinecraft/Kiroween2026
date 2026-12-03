import fc from "fast-check";
import { describe, it, expect } from "vitest";

import { maskPhoneNumber } from "./mask-phone";

// Feature: senior-phone-number-provisioning, Property 14: Masked rendering always shows exactly the last 4 digits
// **Validates: Requirements 4.1**

// Valid E.164: "+", first digit 1-9, then 7-14 more digits (8-15 total).
const e164Arb = fc
  .tuple(
    fc.integer({ min: 1, max: 9 }),
    fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 7, maxLength: 14 }),
  )
  .map(([first, rest]) => `+${first}${rest.join("")}`);

describe("maskPhoneNumber (E.164)", () => {
  it("Property 14: masked output contains exactly the last 4 digits and no other digit", () => {
    fc.assert(
      fc.property(e164Arb, (e164) => {
        const masked = maskPhoneNumber(e164);
        const maskedDigits = masked.replace(/\D/g, "");

        expect(maskedDigits).toBe(e164.slice(-4));
        expect(maskedDigits).toHaveLength(4);
      }),
      { numRuns: 100 },
    );
  });
});
