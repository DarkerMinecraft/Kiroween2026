---
inclusion: fileMatch
fileMatchPattern: ["src/app/**/*.tsx", "src/components/**/*.tsx", "src/app/globals.css"]
---

# Mabel UI patterns (landing and dashboards)

This file records how the shipped landing page and the three dashboards are built today.
`design-system.md` owns the tokens, fonts and hard rules (colors, no gradients, pills, masked numbers).
This file owns the layout, component recipes and per-surface differences. Do not repeat token hex
values in components: use the Tailwind token names (`bg-ink`, `text-navy`, `border-line`, and so on).

## Surfaces

| Surface | Route | Feel | Layout |
|---|---|---|---|
| Landing | `/` | Editorial, generous space | Full-width sections inside `Wrap` (max 1200px) |
| Caregiver dashboard | `/caregiver` | Dense, operational, "switchboard console" | Ink sidebar plus paper main area |
| Senior dashboard | `/senior` | Large, calm, forgiving | One centered column, max `max-w-3xl` |
| Partner dashboard | `/partner` | Plain shadcn `Card` layout with `text-muted-foreground` labels and `divide-y` lists. It has not adopted the caregiver panel recipe. | Read `partner/page.tsx` before adding UI. New partner UI should use the caregiver panel recipe. |

## Breakpoints

- Layout switches at `min-[900px]:`. Wide two-column dashboard grids switch at `min-[1100px]:`.
- Write mobile first. Do not use `md:` or `lg:` for layout. `sm:` appears only for small padding bumps on the senior page.
- Everything must work at 375px (senior page at 320px). Wide content scrolls inside its own box.

## Shared primitives (`src/components/landing/primitives.tsx`)

Import these instead of rewriting them. The dashboards already reuse `Lamp` and `MabelMark`.

- `Wrap`: centered column, `max-w-[1200px]`, `px-4 min-[900px]:px-10`.
- `Eyebrow`: mono 12px, `tracking-[0.12em]`, uppercase, `text-lamp-text`, above section headings.
- `Lamp`: 8px amber dot with a `ring-4 ring-lamp/25` glow. Decorative (`aria-hidden`). Pass `className` to resize (final CTA uses `size-3.5 ring-[7px]`).
- `Em`: italic Fraunces, `font-medium text-navy`, for the emphasized phrase in a heading. On ink backgrounds write the `<em>` inline with `text-lamp`.
- `MabelMark` (in `site-nav.tsx`): ring, dashed ring, amber center. Pair with the serif wordmark "Mabel".

## Landing page

Section order and backgrounds, top to bottom:

1. LetsHelp strip: `bg-ink`, mono 12px, `text-white/80`, link in `text-lamp`.
2. Nav: `bg-paper border-b border-line`, height 76px. Links hide below 900px. The session CTA always stays.
3. Hero (paper): two columns `1.05fr / .95fr` at 900px, gap 72px. Mono eyebrow with a `Lamp`, h1 46px mobile and 76px desktop, `leading-[1.02]`, `tracking-[-0.025em]`, one `Em` phrase. Paragraph `text-body`, max 520px. Reassurance list in `text-sm text-muted-foreground`. Right column is the live-call mock.
4. Stats band: `bg-navy text-white`. Mono heading line, three columns divided by `border-white/15`, figure in serif 40px/52px, source link in `text-lamp` with `↗` and an sr-only "(opens in a new tab)".
5. How it works, solution ("What Mabel hears"), then families: paper and sand alternate. Section padding is `py-20 min-[900px]:py-28` (how-it-works uses 120px on top).
6. FAQ: `bg-card border-t border-line`. Native `<details>` with a `+` that rotates 45 degrees when open. The first item is open. No client JS.
7. Final CTA: `bg-ink text-white`, centered, large `Lamp`, h1-size heading with a lamp-colored italic phrase, lamp pill primary, outlined white pill secondary.
8. Footer.

Heading sizes: section h2 is `text-4xl` mobile and `text-5xl` to `text-[60px]` desktop, `leading-[1.05]`, `tracking-[-0.02em]`. Card titles in steps are 28px serif.

Every section uses `aria-labelledby` pointing at its heading id.

### The "wire" motif

- A dashed hairline (`border-t border-dashed border-wire`) runs behind the three how-it-works steps. It shows from 900px up only.
- Each step hangs a 14px node on the wire: hollow navy ring (screen), lamp with glow (whisper), solid navy (family). Below 900px the wire is hidden and steps are separated by `border-t border-line`.
- Step label is mono and numbered, such as `01 · BEFORE IT RINGS`.

### Live-call mock (hero)

Dark `bg-ink` panel, `rounded-[20px]`, with `role="img"` and a full `aria-label` describing the call. The inner content is `aria-hidden`. Parts:

- Header row in mono: `Lamp` + `LINE 1 · LIVE CALL`, time on the right.
- Caller row: serif name, masked number in mono (`(202) ••• 0199`).
- Transcript rows: grid `84px 1fr`, mono speaker label in `text-white/60`, text `text-white/90`.
- Whisper block: `bg-lamp text-ink rounded-[14px]`, mono label `WHISPER · ONLY <NAME> HEARS THIS`, whisper text in serif 19px, in quotes, starting "Operator here."
- Chips: mono 12px pills (`bg-white/10`), and one outlined lamp chip for the action ("Press 1 to join").

## Buttons

- Landing and dashboard buttons are pills: `rounded-full`, `min-h-11`, `font-semibold`.
- Primary on light: `bg-navy text-white hover:bg-ink`. Primary on ink: `bg-lamp text-ink hover:bg-lamp/85`.
- Secondary: `border border-wire text-ink hover:bg-sand` on light, `border border-white/35 text-white hover:bg-white/10` on ink.
- Focus: `focus-visible:outline-2 focus-visible:outline-offset-2` with `outline-navy` (light) or `outline-lamp` (ink).
- The shared `src/components/ui/button.tsx` is the shadcn default and is small (`h-7`, `rounded-md`). It does not meet the 44px rule alone. Dashboards wrap it with a local pill class:
  `const PILL = "h-auto min-h-11 rounded-full px-4 text-sm font-semibold"`, then add `bg-navy text-white hover:bg-ink` for primary, `variant="ghost"` with `text-navy` for quiet actions, and `border border-line text-body` for Remove. Reuse this recipe.
- Landing CTAs come from `SessionCta` (`nav`, `hero`, `final` variants). It takes `dashboardPath` and holds no session logic. Add new landing CTAs through it.

## Forms

- Inputs: `h-11 rounded-xl bg-card px-3.5 text-base`. Always paired with a `Label` and matching `htmlFor` and `id`.
- Layout: `grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end` for inline add forms, otherwise `space-y-2` per field.
- Pending state: the button is disabled and its label changes ("Saving…"). Empty required input also disables submit.
- Errors go through `ActionError` (`caregiver/_components/action-error.tsx`) under the form. Server actions are wrapped with `useDashboardAction`, which returns `run`, `isPending` and `failure`.
- Phone numbers use `inputMode="tel"`, placeholder `+1 555 123 4567`.

## Caregiver dashboard

### Shell

- Root: `flex min-h-screen flex-col bg-paper text-ink min-[900px]:flex-row`.
- Sidebar: `bg-ink p-5 text-white`, 256px wide (`min-[900px]:w-64`), stacks on top on mobile. Contains the `MabelMark` + serif wordmark, then a "PROTECTING" mono label and the linked-senior list.
- Senior row: `min-h-12 rounded-xl px-3.5 py-2.5`. Selected row has `border border-white/15 bg-white/10` and a `bg-lamp` dot. Unselected has a `bg-white/30` dot and `hover:bg-white/5`. Use `aria-current="page"` on the selected link.
- Main: `min-w-0 flex-1 px-4 py-6 min-[900px]:px-11 min-[900px]:py-9`.
- Header: mono "MABEL" label, serif `text-3xl` page title, muted subtitle, `SignOutButton` on the right.

### Panels

```
PANEL      = "rounded-2xl border border-line bg-card p-5"
H2         = "font-serif text-xl font-medium tracking-[-0.02em]"
MONO_LABEL = "font-mono text-[11px] tracking-[0.1em] text-muted-foreground uppercase"
```

- Each panel is a `<section aria-labelledby>` with an `h3` using `H2`. Panels sit in `grid gap-5 min-[1100px]:grid-cols-2`.
- Call history and the side column: `grid gap-7 min-[1100px]:grid-cols-[minmax(0,1fr)_320px]`. Always add `min-w-0` to grid children so long text truncates.
- Secondary or rare actions (such as "Add another senior") go inside a `<details>` styled as a panel, with a serif summary and `min-h-11`.
- Page-level warnings use `role="alert"` with `rounded-2xl border border-lamp bg-lamp/15 px-5 py-4 text-sm`. Amber means "needs your action", not "error".
- Key/value facts use `<dl>` with a `MONO_LABEL` `dt` and a normal `dd`, laid out with `flex flex-wrap gap-x-8 gap-y-2`.
- Checklists use `divide-y divide-line`. Each row starts with a fixed `w-14` mono status: `DONE` in `text-muted-foreground`, `TO DO` in `text-lamp-text`. Done text is `text-body`, pending text is `text-ink`.
- Unmet-condition notice inside a panel: `rounded-xl bg-sand px-4 py-3 text-sm` with a semibold title and a bulleted list.

### Status and badges

| Element | Look |
|---|---|
| `StatusBadge` | `rounded-full border border-line bg-card px-2.5 py-0.5 text-xs font-semibold` with a 6px dot: `bg-ok` Protected, `bg-alert` Needs attention, `bg-lamp` Setup incomplete |
| `ProtectionStatus` active | Soft green pill (`#E5F0EA` background, `#1F5A41` text, `bg-ok` dot) |
| `ProtectionStatus` other | `border border-wire` pill with a `Lamp` and the state label |
| Scam warning (call row) | Solid pill `bg-alert text-white text-[13px] font-semibold` |
| Normal outcome (call row) | Outlined pill `border border-wire text-[13px]` with the outcome label |
| "Primary" tag | `rounded-full border border-wire`, mono 11px uppercase |

Green is only for "Protected". Red-orange (`alert`) is only for scam warnings and "Needs attention". Do not invent other status colors.

### Call record row

`<li>` as `rounded-2xl border border-line bg-card px-5 py-4`. Top row: badge, then caller (contact name, else masked number, `truncate font-semibold`) with a mono 12px subline, and the local time in mono on the right. Below, in order: caller message in a `bg-sand rounded-[10px]` box (only when a message was taken), the report ("Said:" in semibold ink, then body text), then "Flagged during the call" with `MONO_LABEL` and risk scores in `font-mono text-lamp-text`. The list is an `<ol>` with `gap-3`, newest first.

## Senior dashboard

Built for readability, not density. It differs from the caregiver console on purpose.

- Root gets a text-size class and a contrast class from `src/lib/dashboard/senior-theme.ts` (`text-base`, `text-xl` default, `text-2xl`). Never hard-code `px` font sizes here. Size everything in `em` (`text-[0.9em]`, `text-[1.2em]`, `text-[1.5em]`) so the preference scales it all.
- Container: `mx-auto max-w-3xl flex-col gap-4 p-4 sm:p-6`. One column at every width.
- Sections use the shadcn `Card` through a local `SectionCard` (title at `1.2em`, optional description at `0.9em`) and apply `cardContrastClass`.
- Plain, full-sentence labels: "Call forwarding", "Who we call if something looks wrong". Values are `font-semibold` with `break-all` or `break-words` for numbers and names.
- "Today" is a 2-column grid of boxes with `ring-1 ring-foreground/20 p-3` and a `1.5em` value.
- Lists use `divide-y divide-foreground/20`, one stacked block per item (name, number, time, outcome).
- Scam warning here is a tinted badge: `bg-destructive/15 text-destructive ring-1 ring-destructive/40`. Use ring and tint instead of the caregiver solid pill so it still reads in high contrast.
- High contrast overrides the CSS variables (black on white, `--border: #000`, cards get `ring-2 ring-black`). Colors must come from the variables (`text-foreground`, `text-muted-foreground`, `bg-background`). Do not use `text-ink`, `bg-paper` or raw hex in senior components, or high contrast will not apply.
- The senior sees the full protection number. Caregiver views mask to the last 4 digits.
- "Call caregiver" is the first action under the greeting when an escalation target exists.

## Copy and voice

- Mabel speaks as "Operator here." Whispers are short, plain and tell the person exactly what to do.
- UI copy talks to the family member directly and in plain words. Prefer "Add number" to "Create contact entry".
- Mono labels are uppercase and short: `LINE 1 · LIVE CALL`, `PROTECTING`, `01 · BEFORE IT RINGS`.
- Examples use the same cast: Margaret (parent), Maria (daughter), Danny (the scammer's claimed grandson), Dr. Patel's office. Numbers are masked.

## Accessibility baseline

- Decorative shapes (`Lamp`, waveform bars, mark) are `aria-hidden`. Mock UI is one `role="img"` with a descriptive label.
- Every `section` has `aria-labelledby`. `nav` has `aria-label`.
- Touch targets are at least 44px (`min-h-11`), including inline links in dense areas (`py-2` or `min-h-11 inline-flex items-center`).
- External links use `target="_blank" rel="noopener noreferrer"` and an sr-only "(opens in a new tab)".
- Text contrast: use `text-muted-foreground` for secondary text on paper and card. Use `text-lamp-text`, not `text-lamp`, for amber text on light backgrounds. `text-lamp` is for dark backgrounds only.
- Prefer native elements (`details`, `dl`, `ol`) over scripted widgets.

## Known inconsistencies (fix when touching these files)

- The "Protected" pill in `protection-status.tsx` uses raw hex (`#E5F0EA`, `#1F5A41`). Promote them to tokens if the pill is used elsewhere.
- The how-it-works waveform uses raw `#E09A1B` for the whisper bars. `MabelMark` uses raw `#1E3A5F` and `#F2B33D`. SVG fills cannot read Tailwind classes, so keep these values in sync with `globals.css`.
- `src/components/ui/button.tsx` imports `cn` from `"cn"` while the rest of the app uses `@/lib/utils`.
- The senior dashboard does not use the paper/ink shell. That is intentional (see above), not a bug.
