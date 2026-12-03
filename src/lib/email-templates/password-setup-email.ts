import { escapeHtml, renderEmailLayout } from "./layout";
import type { RenderedEmail } from "./verification-email";

export interface PasswordSetupEmailProps {
  readonly recipientName: string;
  readonly setupUrl: string;
  readonly expiresInDays: number;
}

const IGNORE_NOTICE =
  "If you were not expecting this, you can ignore this email. Nothing changes until you choose a password.";

/** The email that lets a Senior choose their own password (invite or reset). */
export const renderPasswordSetupEmail = (
  props: PasswordSetupEmailProps,
): RenderedEmail => {
  const days = props.expiresInDays;
  const expiry = `${days} ${days === 1 ? "day" : "days"}`;
  const name = escapeHtml(props.recipientName);
  const subject = "Choose your password for Mabel";
  const bodyHtml =
    `<p style="margin:0 0 12px 0;">Hi ${name},</p>` +
    `<p style="margin:0;">Choose a password to sign in to Mabel. This link expires in ${escapeHtml(expiry)}.</p>`;
  const html = renderEmailLayout({
    eyebrow: "Mabel \u00b7 Line 1 \u00b7 Sign in",
    heading: "Choose your password",
    bodyHtml,
    ctaLabel: "Choose password",
    ctaUrl: props.setupUrl,
    footerNote: IGNORE_NOTICE,
  });
  const text = [
    `Hi ${props.recipientName},`,
    "",
    "Choose a password to sign in to Mabel.",
    `This link expires in ${expiry}:`,
    props.setupUrl,
    "",
    IGNORE_NOTICE,
  ].join("\n");
  return { subject, html, text };
};
