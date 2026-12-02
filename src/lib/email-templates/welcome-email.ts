import { escapeHtml, renderEmailLayout } from "./layout";
import type { RenderedEmail } from "./verification-email";

export interface WelcomeEmailProps {
  readonly recipientName: string;
  readonly dashboardUrl: string;
}

const IGNORE_NOTICE =
  "If you did not register for Mabel, you can ignore this email.";

export const renderWelcomeEmail = (props: WelcomeEmailProps): RenderedEmail => {
  const name = escapeHtml(props.recipientName);
  const subject = "Welcome to Mabel";

  const bodyHtml =
    `<p style="margin:0 0 12px 0;">Hi ${name},</p>` +
    `<p style="margin:0;">Your email and phone number are verified. Your Mabel account is ready.</p>`;

  const html = renderEmailLayout({
    eyebrow: "Mabel · Line 1 · Ready",
    heading: "Your account is ready",
    bodyHtml,
    ctaLabel: "Open your dashboard",
    ctaUrl: props.dashboardUrl,
    footerNote: IGNORE_NOTICE,
  });

  const text = [
    `Hi ${props.recipientName},`,
    "",
    "Your email and phone number are verified. Your Mabel account is ready.",
    "Open your dashboard:",
    props.dashboardUrl,
    "",
    IGNORE_NOTICE,
  ].join("\n");

  return { subject, html, text };
};
