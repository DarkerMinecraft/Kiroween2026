import { describe, expect, it } from "vitest";
import { CALL_DISPOSITIONS, CALL_OUTCOMES } from "@/lib/constants";
import { labelForDisposition } from "./disposition-labels";

describe("labelForDisposition", () => {
  it("labels every known disposition and outcome with a readable string", () => {
    const values = [
      ...Object.values(CALL_DISPOSITIONS),
      ...Object.values(CALL_OUTCOMES),
    ];
    for (const value of values) {
      const label = labelForDisposition(value);
      expect(label).not.toBe(value);
      expect(label).not.toContain("_");
    }
  });

  it("falls back to the stored value for unknown values", () => {
    expect(labelForDisposition("something_new")).toBe("something_new");
    expect(labelForDisposition("toString")).toBe("toString");
  });
});
