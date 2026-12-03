import { describe, expect, it } from "vitest";
import { placeholderEmailFor } from "@/lib/placeholder-email";
import {
  buildPrivacyMailto,
  formatDateUtc,
  signInIdentifier,
  visibleEmail,
} from "./account-display";

// All values are fake.

describe("visibleEmail", () => {
  it("hides the reserved placeholder email of a username-only Senior", () => {
    expect(visibleEmail(placeholderEmailFor("fake-senior"))).toBeNull();
  });

  it("returns a real email unchanged", () => {
    expect(visibleEmail("person@example.com")).toBe("person@example.com");
  });
});

describe("signInIdentifier", () => {
  it("uses the username for a placeholder email", () => {
    expect(signInIdentifier(placeholderEmailFor("fake-senior"), "fake-senior")).toBe("fake-senior");
  });

  it("falls back to an empty string when a placeholder has no username", () => {
    expect(signInIdentifier(placeholderEmailFor("x"), null)).toBe("");
  });

  it("uses the email for a real address", () => {
    expect(signInIdentifier("person@example.com", "ignored")).toBe("person@example.com");
  });
});

describe("buildPrivacyMailto", () => {
  it("targets the mailbox and encodes a subject with the request type and account", () => {
    const href = buildPrivacyMailto("privacy@example.test", "correction", "person@example.com");
    expect(href.startsWith("mailto:privacy@example.test?subject=")).toBe(true);
    const subject = decodeURIComponent(href.split("subject=")[1]);
    expect(subject).toBe("Request to correct my data (account: person@example.com)");
  });

  it.each([
    ["human_review", "Request for human review of an automated result"],
    ["appeal", "Appeal of a refused privacy request"],
  ] as const)("uses a distinct subject for %s", (type, text) => {
    const href = buildPrivacyMailto("privacy@example.test", type, "fake-user");
    expect(decodeURIComponent(href.split("subject=")[1])).toBe(`${text} (account: fake-user)`);
  });

  it("percent-encodes characters that would break the query", () => {
    const href = buildPrivacyMailto("privacy@example.test", "appeal", "a&b=c");
    expect(href.split("subject=")[1]).not.toMatch(/[&=\s]/);
  });
});

describe("formatDateUtc", () => {
  it("formats in UTC regardless of time of day", () => {
    expect(formatDateUtc(new Date("2026-12-02T23:30:00Z"))).toBe("December 2, 2026");
  });
});
