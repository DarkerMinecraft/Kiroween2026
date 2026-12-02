import { describe, expect, it } from "vitest";
import { maskPhoneNumber } from "@/lib/dashboard/mask-phone";

describe("maskPhoneNumber", () => {
  it("keeps only the last 4 digits", () => {
    expect(maskPhoneNumber("+15551234567")).toBe("••••4567");
    expect(maskPhoneNumber("(555) 123-4567")).toBe("••••4567");
  });

  it("fully masks values with 4 or fewer digits", () => {
    expect(maskPhoneNumber("1234")).toBe("••••");
    expect(maskPhoneNumber("")).toBe("••••");
  });
});
