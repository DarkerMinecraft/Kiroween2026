import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { escapeHtml } from "./layout";
import { renderVerificationEmail } from "./verification-email";
import { renderWelcomeEmail } from "./welcome-email";

const RUNS = { numRuns: 100 };

const DESIGN_TOKENS = new Set([
  "#0f1f35",
  "#1e3a5f",
  "#f8f4ec",
  "#fffdf8",
  "#e4dccb",
  "#5b6474",
  "#3d4656",
  "#f2b33d",
  "#8a5300",
]);

const nameArb = fc.stringMatching(/^[A-Za-z][A-Za-z '.-]{0,30}$/);
const urlArb = fc.webUrl({ withFragments: false, withQueryParameters: true });
const specialNameArb = fc
  .tuple(
    fc.string({ maxLength: 10 }),
    fc.constantFrom("<", ">", "&", '"', "'"),
    fc.string({ maxLength: 10 }),
  )
  .map(([a, c, b]) => `${a}${c}${b}`)
  // Keep names free of the ",</p>" delimiter used for extraction below.
  .filter((n) => !n.includes(",</p>"));

type Rendered = { subject: string; html: string; text: string };

const renderers = (name: string, url: string, hours: number) =>
  [
    {
      kind: "verification",
      out: renderVerificationEmail({
        recipientName: name,
        verificationUrl: url,
        expiresInHours: hours,
      }) as Rendered,
    },
    {
      kind: "welcome",
      out: renderWelcomeEmail({
        recipientName: name,
        dashboardUrl: url,
      }) as Rendered,
    },
  ] as const;

describe("email templates", () => {
  it("Property 22: structural and content invariants", () => {
    // Feature: registration-phone-email-verification, Property 22: Email template structural and content invariants hold for all generated input
    // **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.9, 5.10, 10.1**
    fc.assert(
      fc.property(nameArb, urlArb, (name, url) => {
        for (const { kind, out } of renderers(name, url, 24)) {
          const { html } = out;
          const colors = html.match(/(?<!&)#[0-9a-fA-F]{3,8}\b/g) ?? [];
          // Hex colors only appear inside style attributes, never from the URL (no fragments).
          const styleColors = [...html.matchAll(/style="([^"]*)"/g)]
            .flatMap((m) => m[1].match(/#[0-9a-fA-F]{3,8}\b/g) ?? [])
            .map((c) => c.toLowerCase());
          expect(colors.length).toBeGreaterThan(0);
          for (const c of styleColors) expect(DESIGN_TOKENS.has(c)).toBe(true);

          expect(html).toContain("Fraunces");
          expect(html).toContain("Georgia");
          expect(html).toContain("Instrument Sans");
          expect(html).toContain("Helvetica");
          expect(html).toContain("JetBrains Mono");
          expect(html).toContain("monospace");
          expect(html).toContain("min-height:44px");
          expect(html).toContain("border-radius:999px");
          expect(html).toContain("background-color:#1E3A5F");
          expect(html).toContain("#F2B33D");

          expect(html).not.toMatch(/gradient/i);
          expect(html).not.toMatch(/border-left/i);
          expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
          for (const m of html.matchAll(/<img\b[^>]*>/g))
            expect(m[0]).toMatch(/\balt="[^"]+"/);

          expect(html).toContain("Mabel");
          expect(html).toContain(
            "If you did not register for Mabel, you can ignore this email.",
          );
          if (kind === "verification") expect(html).toContain("24 hours");
        }
      }),
      RUNS,
    );
  });

  it("Property 23: plain text contains the link and expiry", () => {
    // Feature: registration-phone-email-verification, Property 23: Plain-text alternative always contains the link and expiry
    // **Validates: Requirements 5.7**
    fc.assert(
      fc.property(
        nameArb,
        urlArb,
        fc.integer({ min: 1, max: 720 }),
        (name, url, hours) => {
          const { text } = renderVerificationEmail({
            recipientName: name,
            verificationUrl: url,
            expiresInHours: hours,
          });
          expect(text).toContain(url);
          expect(text).toContain(`${hours} ${hours === 1 ? "hour" : "hours"}`);
          expect(renderWelcomeEmail({ recipientName: name, dashboardUrl: url }).text).toContain(url);
        },
      ),
      RUNS,
    );
  });

  it("Property 24: rendering is a pure function", () => {
    // Feature: registration-phone-email-verification, Property 24: Email rendering is a pure function
    // **Validates: Requirements 5.12**
    fc.assert(
      fc.property(
        fc.string({ maxLength: 40 }),
        urlArb,
        fc.integer({ min: 1, max: 720 }),
        (name, url, hours) => {
          const v = {
            recipientName: name,
            verificationUrl: url,
            expiresInHours: hours,
          };
          expect(renderVerificationEmail(v)).toEqual(renderVerificationEmail({ ...v }));
          const w = { recipientName: name, dashboardUrl: url };
          expect(renderWelcomeEmail(w)).toEqual(renderWelcomeEmail({ ...w }));
        },
      ),
      RUNS,
    );
  });

  it("Property 25: recipient names are HTML-escaped", () => {
    // Feature: registration-phone-email-verification, Property 25: Recipient names are always HTML-escaped
    // **Validates: Requirements 5.13, 10.2**
    fc.assert(
      fc.property(specialNameArb, urlArb, (name, url) => {
        for (const { out } of renderers(name, url, 24)) {
          const start = out.html.indexOf("Hi ") + 3;
          const end = out.html.indexOf(",</p>", start);
          const segment = out.html.slice(start, end);
          expect(segment).toBe(escapeHtml(name));
          expect(segment).not.toMatch(/[<>"']/);
          expect(segment).not.toMatch(/&(?!(amp|lt|gt|quot|#39);)/);
        }
      }),
      RUNS,
    );
  });
});
