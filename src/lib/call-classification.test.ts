import { describe, expect, it } from "vitest";

import { classifyCaller } from "@/lib/call-classification";

const base = { defaultRegion: "US" as const };

describe("classifyCaller", () => {
  it("blocked wins over saved", () => {
    const r = classifyCaller({
      ...base,
      rawNumber: "(415) 555-2671",
      blockedNumbers: [{ e164Number: "+14155552671" }],
      savedContacts: [{ e164Number: "+14155552671" }],
    });
    expect(r.callerClass).toBe("blocked");
  });

  it("matches saved contacts", () => {
    const r = classifyCaller({
      ...base,
      rawNumber: "+14155552671",
      blockedNumbers: [],
      savedContacts: [{ e164Number: "+14155552671" }],
    });
    expect(r.callerClass).toBe("saved");
  });

  it("unmatched valid number is unknown", () => {
    const r = classifyCaller({
      ...base,
      rawNumber: "+14155552671",
      blockedNumbers: [],
      savedContacts: [],
    });
    expect(r).toMatchObject({ callerClass: "unknown", normalizationFailed: false });
  });

  it("unnormalizable number is unknown with raw preserved", () => {
    const r = classifyCaller({
      ...base,
      rawNumber: " abc-123 ",
      blockedNumbers: [{ e164Number: "+14155552671" }],
      savedContacts: [],
    });
    expect(r).toEqual({
      callerClass: "unknown",
      e164: null,
      rawNumber: " abc-123 ",
      normalizationFailed: true,
    });
  });
});
