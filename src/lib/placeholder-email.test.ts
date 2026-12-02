import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isPlaceholderEmail, placeholderEmailFor } from "./placeholder-email";

describe("placeholder email", () => {
  it("builds the reserved-domain address", () => {
    expect(placeholderEmailFor("Margaret_H")).toBe(
      "margaret_h@senior.mabel.invalid",
    );
  });

  it("recognises placeholders case-insensitively and ignores real emails", () => {
    expect(isPlaceholderEmail(" Margaret@SENIOR.mabel.invalid ")).toBe(true);
    expect(isPlaceholderEmail("margaret@example.com")).toBe(false);
    expect(isPlaceholderEmail("a@evil-senior.mabel.invalid.com")).toBe(false);
  });

  it("is unique per username and always recognised", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9_.]{3,30}$/),
        fc.stringMatching(/^[a-z0-9_.]{3,30}$/),
        (a, b) => {
          expect(isPlaceholderEmail(placeholderEmailFor(a))).toBe(true);
          expect(placeholderEmailFor(a) === placeholderEmailFor(b)).toBe(
            a === b,
          );
        },
      ),
    );
  });
});
