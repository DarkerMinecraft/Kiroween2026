---
inclusion: fileMatch
fileMatchPattern: ["src/app/**/*.tsx", "src/components/**/*.tsx", "src/app/globals.css", "src/app/layout.tsx"]
---

# Mabel design system

Mabel is a LetsHelp service. It shares the parent brand's serif (Fraunces), navy and amber,
but has its own identity: **a modern switchboard operator**. The signature motif is the
amber **line lamp** (a small glowing dot), dashed "wires", and monospace "call log" labels.
The approved reference mockups are `docs/design/homepage.reference.html` and
`docs/design/caregiver-dashboard.reference.html` (design-canvas source files: inline styles, `{{ }}` holes and the
`DCLogic` script are mockup syntax, not code to copy). Match their look and copy.

## Tokens (put these in `src/app/globals.css` and map the shadcn variables to them)

| Token | Hex | Use |
|---|---|---|
| ink | `#0F1F35` | body text, dark panels, footer CTA |
| navy | `#1E3A5F` | primary buttons, links, italic emphasis (LetsHelp navy) |
| paper | `#F8F4EC` | page background |
| sand | `#F1EBDF` | alternate section background |
| card | `#FFFDF8` | cards and panels on paper |
| line | `#E4DCCB` | borders and hairlines; `#CFC5B1` for dashed wires |
| muted | `#5B6474` | secondary text (passes 4.5:1 on paper) |
| body | `#3D4656` | paragraph text |
| lamp | `#F2B33D` | amber accent: lamps, whisper blocks, CTA on ink |
| lamp-text | `#8A5300` | amber used as text on light backgrounds (eyebrows) |
| alert | `#B9461A` | "Scam warning" badges and counts only |
| ok | `#2E7D5B` | "Protected" status dot only |

shadcn mapping: `--background` paper, `--foreground` ink, `--card` card, `--primary` navy,
`--primary-foreground` white, `--accent` lamp, `--accent-foreground` ink, `--destructive` alert,
`--border`/`--input` line, `--muted-foreground` muted, `--ring` navy, `--radius` 0.75rem.

## Type (load with `next/font/google` in `src/app/layout.tsx`)

- **Fraunces**, weight 500, for headings and big numbers. Emphasis is *italic Fraunces in navy*
  (or lamp on ink), never a coloured highlight word. Tight tracking (`-0.02em`).
- **Instrument Sans** for body and UI (replaces Inter/Geist).
- **JetBrains Mono** for eyebrows, timestamps, phone numbers, labels like `LINE 1 · LIVE CALL`:
  uppercase, 11–12px, `letter-spacing: .08–.12em`.

## Rules

- No gradient washes, no icon-in-a-rounded-square card grids, no left-border accent cards, no emoji.
- Sections are separated by hairlines and background changes (paper, sand, ink), not shadows.
- Buttons are pills (`rounded-full`), min height 44px. Primary: navy on light, lamp on ink.
- Phone numbers are always masked to the last 4 digits in UI and mock data.
- Whisper text is shown in Fraunces on a lamp-coloured block, prefixed "Operator here."
- Scam figures come only from `src/components/landing/statistics.ts`, with their source links.
- Every page works at 375px wide: grids collapse to one column, nav links hide, no horizontal scroll
  (wide tables scroll inside their own box).
