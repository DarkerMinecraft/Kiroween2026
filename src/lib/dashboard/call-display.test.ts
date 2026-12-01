import { describe, expect, it } from "vitest";
import {
  chooseOutcomeValue,
  deriveRiskLabel,
  isMessageTaken,
  parseReportDetails,
} from "./call-display";
import { formatLocalTime, formatUtcFallback } from "./format-time";

describe("deriveRiskLabel", () => {
  it("uses the screener label when there are no flagged events", () => {
    expect(
      deriveRiskLabel({ riskCategory: "Allowed", riskScore: 10, flaggedEvents: [] }),
    ).toEqual({ text: "Allowed (10)", isWarning: false });
  });

  it("returns no text without a category or events", () => {
    expect(deriveRiskLabel({ riskCategory: null, riskScore: null, flaggedEvents: [] }).text).toBeNull();
  });

  it("shows Scam warning with the highest flagged score", () => {
    expect(
      deriveRiskLabel({
        riskCategory: "Allowed",
        riskScore: 10,
        flaggedEvents: [{ riskScore: 85 }, { riskScore: 90 }],
      }),
    ).toEqual({ text: "Scam warning (90)", isWarning: true });
  });

  it("handles flagged events with missing scores", () => {
    expect(
      deriveRiskLabel({
        riskCategory: "Allowed",
        riskScore: 10,
        flaggedEvents: [{ riskScore: null }, { riskScore: 70 }],
      }).text,
    ).toBe("Scam warning (70)");
    expect(
      deriveRiskLabel({ riskCategory: null, riskScore: null, flaggedEvents: [{ riskScore: null }] }).text,
    ).toBe("Scam warning");
  });
});

describe("parseReportDetails", () => {
  it("parses caller, message and outcome lines", () => {
    expect(parseReportDetails("Caller: Sam\nMessage: call me back\nOutcome: message")).toEqual({
      caller: "Sam",
      message: "call me back",
      outcome: "message",
    });
  });

  it("treats none as absent and tolerates case, spacing and CRLF", () => {
    expect(parseReportDetails("summary text\r\n  caller :  Sam \r\nMESSAGE: None\r\n").message).toBeNull();
    expect(parseReportDetails("caller :  Sam ").caller).toBe("Sam");
  });

  it("handles empty or missing text", () => {
    expect(parseReportDetails(undefined)).toEqual({ caller: null, message: null, outcome: null });
    expect(parseReportDetails("")).toEqual({ caller: null, message: null, outcome: null });
  });
});

describe("outcome label choice", () => {
  const base = {
    screeningOutcome: "screening",
    disposition: "connected",
    sessionOutcome: null,
    reportOutcome: null,
  };

  it("uses message_taken instead of caller_hung_up for message calls", () => {
    const input = { ...base, screeningOutcome: "message", sessionOutcome: "caller_hung_up" };
    expect(isMessageTaken(input)).toBe(true);
    expect(chooseOutcomeValue(input)).toBe("message_taken");
  });

  it("detects message taken from not_forwarded plus a message report outcome", () => {
    expect(
      isMessageTaken({ ...base, disposition: "not_forwarded", reportOutcome: "message_taken" }),
    ).toBe(true);
  });

  it("keeps the session outcome otherwise, then the disposition", () => {
    expect(chooseOutcomeValue({ ...base, sessionOutcome: "caller_hung_up" })).toBe("caller_hung_up");
    expect(chooseOutcomeValue(base)).toBe("connected");
  });
});

describe("formatLocalTime", () => {
  const date = new Date("2026-12-02T01:38:00Z");

  it("formats in the given time zone", () => {
    expect(formatLocalTime(date, "America/Los_Angeles")).toBe("Dec 1, 5:38 PM");
    expect(formatLocalTime(date, "UTC")).toBe("Dec 2, 1:38 AM");
  });

  it("falls back to UTC for an invalid zone", () => {
    expect(formatLocalTime(date, "Not/AZone")).toBe("Dec 2, 1:38 AM");
  });

  it("builds a stable UTC fallback", () => {
    expect(formatUtcFallback(date)).toBe("Dec 2, 1:38 AM UTC");
  });
});
