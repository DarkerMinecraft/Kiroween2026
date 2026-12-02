import { escapeHtml, renderEmailLayout } from "./layout";

export interface VerificationEmailProps {
  readonly recipientName: string;
  readonly verificationUrl: string;
  readonly expiresInHours: number;
}

export interface RenderedEmail {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

const IGNORE_NOTICE =
  "If you did not register for Mabel, you can ignore this email.";

export const renderVerificationEmail = (
  props: VerificationEmailProps,
): RenderedEmail => {
  const hours = props.expiresInHours;
  const expiry = `${hours} ${hours === 1 ? "hour" : "hours"}`;
  const name = escapeHtml(props.recipientName);
  const subject = "Confirm your email for Mabel";

  const bodyHtml =
    `<p style="margin:0 0 12px 0;">Hi ${name},</p>` +
    `<p style="margin:0;">Confirm your email address to finish setting up Mabel. This link expires in ${escapeHtml(expiry)}.</p>`;

  const html = renderEmailLayout({
    eyebrow: "Mabel · Line 1 · Verify",
    heading: "Confirm your email",
    bodyHtml,
    ctaLabel: "Confirm email",
    ctaUrl: props.verificationUrl,
    footerNote: IGNORE_NOTICE,
  });

  const text = [
    `Hi ${props.recipientName},`,
    "",
    "Confirm your email address to finish setting up Mabel.",
    `This link expires in ${expiry}:`,
    props.verificationUrl,
    "",
    IGNORE_NOTICE,
  ].join("\n");

  return { subject, html, text };
};
