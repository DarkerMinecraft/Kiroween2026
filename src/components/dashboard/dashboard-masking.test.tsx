import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CallRecordRow } from "@/components/dashboard/call-record-row";
import { KnownContactsManager } from "@/components/dashboard/known-contacts-manager";
import { ProtectionStatus } from "@/components/dashboard/protection-status";
import type { CallRecordView } from "@/lib/dashboard/caregiver";

// jsdom is not installed, so components are rendered to static markup in Node.

describe("dashboard phone masking", () => {
  it("masks the Protection_Number line", () => {
    const html = renderToStaticMarkup(
      <ProtectionStatus provisioningState="active" e164Number="+15550001234" />,
    );
    expect(html).toContain("••••1234");
    expect(html).not.toContain("5550001234");
    expect(html).toContain("Protected");
  });

  it("masks saved-contact numbers, with and without a display name", () => {
    const html = renderToStaticMarkup(
      <KnownContactsManager
        caregiverUserId="u1"
        seniorId="s1"
        contacts={[
          { id: "a", e164Number: "+15550007099", displayName: "Maria", isFamily: true, isPrimary: true },
          { id: "b", e164Number: "+15550004410", displayName: null, isFamily: false, isPrimary: false },
        ]}
      />,
    );
    expect(html).toContain("••••7099");
    expect(html).toContain("••••4410");
    expect(html).not.toContain("5550007099");
    expect(html).not.toContain("5550004410");
    expect(html).toContain("Primary family");
  });

  it("masks the caller number and shows the Scam warning badge", () => {
    const record: CallRecordView = {
      id: "c1",
      callerNumber: "+12020000199",
      knownContactName: null,
      startedAt: new Date("2026-01-01T12:00:00Z"),
      endedAt: null,
      screeningOutcome: "connected",
      riskCategory: null,
      riskScore: null,
      disposition: "forwarded",
      report: null,
      sessionOutcome: null,
      flaggedEvents: [
        { id: "f1", occurredAt: new Date(), redFlagSentence: "Asked for gift cards", riskScore: 90 },
      ],
    } as unknown as CallRecordView;
    const html = renderToStaticMarkup(<ol><CallRecordRow record={record} /></ol>);
    expect(html).toContain("Scam warning (90)");
    expect(html).toContain("••••0199");
    expect(html).not.toContain("2020000199");
    expect(html).not.toContain("border-l-4");
  });
});
