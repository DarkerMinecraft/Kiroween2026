// Shared chrome for Mabel transactional emails. Pure functions, no I/O.
// Colors are the design-system tokens only (.kiro/steering/design-system.md).

const COLOR = {
  ink: "#0F1F35",
  navy: "#1E3A5F",
  paper: "#F8F4EC",
  card: "#FFFDF8",
  line: "#E4DCCB",
  muted: "#5B6474",
  body: "#3D4656",
  lamp: "#F2B33D",
  lampText: "#8A5300",
} as const;

const SERIF = "Fraunces, Georgia, 'Times New Roman', serif";
const SANS = "'Instrument Sans', Helvetica, Arial, sans-serif";
const MONO = "'JetBrains Mono', 'SFMono-Regular', Menlo, Consolas, monospace";

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);

/** Masks a phone number to its last 4 digits, e.g. "•••• 1234". */
export const maskPhoneLast4 = (phone: string): string => {
  const digits = phone.replace(/\D/g, "");
  return `\u2022\u2022\u2022\u2022 ${digits.slice(-4)}`;
};

export interface EmailLayoutProps {
  readonly eyebrow: string;
  readonly heading: string;
  /** Trusted, already-escaped HTML for the body paragraphs. */
  readonly bodyHtml: string;
  readonly ctaLabel: string;
  readonly ctaUrl: string;
  readonly footerNote: string;
}

export const renderEmailLayout = (props: EmailLayoutProps): string => {
  const eyebrow = escapeHtml(props.eyebrow);
  const heading = escapeHtml(props.heading);
  const ctaLabel = escapeHtml(props.ctaLabel);
  const ctaUrl = escapeHtml(props.ctaUrl);
  const footerNote = escapeHtml(props.footerNote);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${heading}</title>
</head>
<body style="margin:0;padding:0;background-color:${COLOR.paper};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${COLOR.paper};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;background-color:${COLOR.card};border:1px solid ${COLOR.line};border-radius:12px;">
<tr><td style="padding:28px 24px 8px 24px;font-family:${MONO};font-size:12px;letter-spacing:0.1em;text-transform:uppercase;color:${COLOR.lampText};">
<span style="display:inline-block;width:10px;height:10px;border-radius:5px;background-color:${COLOR.lamp};vertical-align:middle;margin-right:8px;" role="img" aria-label="Amber line lamp"></span><span style="vertical-align:middle;">${eyebrow}</span>
</td></tr>
<tr><td style="padding:8px 24px 0 24px;font-family:${SERIF};font-weight:500;font-size:28px;line-height:1.2;letter-spacing:-0.02em;color:${COLOR.ink};">
<h1 style="margin:0;font-family:${SERIF};font-weight:500;font-size:28px;line-height:1.2;letter-spacing:-0.02em;color:${COLOR.ink};">${heading}</h1>
</td></tr>
<tr><td style="padding:16px 24px 0 24px;font-family:${SANS};font-size:16px;line-height:1.6;color:${COLOR.body};">
${props.bodyHtml}
</td></tr>
<tr><td style="padding:24px 24px 8px 24px;">
<a href="${ctaUrl}" style="display:inline-block;box-sizing:border-box;min-height:44px;line-height:44px;padding:0 28px;border-radius:999px;background-color:${COLOR.navy};color:${COLOR.card};font-family:${SANS};font-size:16px;font-weight:600;text-decoration:none;text-align:center;">${ctaLabel}</a>
</td></tr>
<tr><td style="padding:16px 24px 0 24px;font-family:${SANS};font-size:14px;line-height:1.5;color:${COLOR.muted};">
If the button does not work, copy this link into your browser:<br>
<a href="${ctaUrl}" style="color:${COLOR.navy};word-break:break-all;">${ctaUrl}</a>
</td></tr>
<tr><td style="padding:24px 24px 28px 24px;">
<div style="border-top:1px solid ${COLOR.line};padding-top:16px;font-family:${SANS};font-size:14px;line-height:1.5;color:${COLOR.muted};">${footerNote}</div>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
};
