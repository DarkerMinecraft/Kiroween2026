# Implementation Plan: Landing Page

## Overview

Rebuild the `/` route as five ordered Server Component sections (Hero, Problem, Solution, How It Works, Final CTA) under `src/components/landing/`. Language: TypeScript. The session read stays in `src/app/page.tsx` and its resulting `dashboardPath` is passed to two `SessionCta` instances. Statistics live in one typed data module. Before writing code, read the relevant guide in `node_modules/next/dist/docs/` (per AGENTS.md). Component files use arrow-function constants with named exports; only `page.tsx` default-exports. No new runtime dependencies.

## Tasks

- [x] 1. Statistics data module
  - [x] 1.1 Create `src/components/landing/statistics.ts`
    - Read the relevant Next.js guide in `node_modules/next/dist/docs/` first
    - Define `ApprovedSource` and `Statistic` types and the `STATISTICS` array
    - Open each candidate source URL and copy figure, unit, population and period from that page. Exclude any figure that cannot be confirmed
    - Include 2 to 4 entries, at least one `FTC` and one `FBI IC3`; describe figures as "reported losses" or similar, with no causal claims
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.7, 3.8, 3.9, 10.5, 10.7_

  - [x] 1.2 Write unit tests and property test for `STATISTICS`
    - Create `src/components/landing/statistics.test.ts`
    - **Property 3: Statistic population satisfies the approved-source count and coverage invariant**
    - **Validates: Requirements 3.1, 3.5**
    - Also check every `sourceUrl` is a well-formed `https://` URL and every entry has a non-empty `period`
    - _Requirements: 3.1, 3.2, 3.5_

- [x] 2. Session-aware call to action
  - [x] 2.1 Create `src/components/landing/session-cta.tsx`
    - Export `SessionCtaProps` and `SessionCta` (no `use client`, no hooks)
    - Render the dashboard link ("Go to your dashboard") when `dashboardPath` is defined; otherwise render "Sign in" (`/login`) and "Create an account" (`/login?mode=signup`)
    - Use `buttonVariants` from `src/components/ui/button.tsx` and `Link` from `next/link`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 9.4, 10.1, 10.2, 10.4, 10.5_

  - [x] 2.2 Write property test for `SessionCta`
    - Create `src/components/landing/session-cta.test.tsx` (jsdom environment comment)
    - **Property 1: Session CTA renders the dashboard link exactly when a dashboard path resolves**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4**

  - [x] 2.3 Write unit tests for `SessionCta`
    - In the same test file, check `/caregiver`, `/senior` and `/partner` render only the dashboard link, and `undefined` renders both auth links
    - _Requirements: 7.1, 7.2, 7.3, 7.4_

- [x] 3. Section components
  - [x] 3.1 Create `src/components/landing/hero-section.tsx`
    - `h1` headline for Caregivers, product name "Senior Call Shield", one paragraph of 40 words or fewer, and `<SessionCta dashboardPath={...} />`
    - No Partner content
    - _Requirements: 1.3, 2.1, 2.2, 2.3, 2.4, 8.4, 9.2, 9.5_

  - [x] 3.2 Create `src/components/landing/problem-section.tsx`
    - `h2` plus a list rendered from `STATISTICS`; each item shows value, label, source name, period, and a Source_Link with `target="_blank"`, `rel="noopener noreferrer"` and a visible new-tab indication
    - No Partner content
    - _Requirements: 1.3, 3.2, 3.6, 3.9, 8.4, 9.2, 9.6_

  - [x] 3.3 Create `src/components/landing/solution-section.tsx`
    - `h2` plus 3 to 4 typed items (title, description of 30 words or fewer) covering screening of calls to the Protection_Number, the four classifications (Known, Allowed, Spam, Fraud), and dashboard review of call history and reports
    - Check each claim against `README.md`
    - Use `Card` from `src/components/ui/card.tsx`; export the content array for tests
    - _Requirements: 1.3, 4.1, 4.2, 4.3, 4.4, 4.5, 9.2_

  - [x] 3.4 Create `src/components/landing/how-it-works-section.tsx`
    - `h2` plus an `<ol>` of 3 to 4 typed steps (title, description of 25 words or fewer): create Caregiver account, add a Senior and receive a Protection_Number, review screened calls from the dashboard
    - Export the content array for tests
    - No Partner content
    - _Requirements: 1.3, 5.1, 5.2, 5.3, 5.4, 8.4, 9.2_

  - [x] 3.5 Create `src/components/landing/final-cta-section.tsx`
    - `h2`, one sentence of supporting text, `<SessionCta dashboardPath={...} />`
    - One small-type Partner mention line linking to `/login`
    - _Requirements: 1.3, 6.1, 6.2, 8.1, 8.2, 8.3, 9.2, 9.4_

  - [x] 3.6 Write unit tests for static section content
    - Create `src/components/landing/content.test.ts`
    - Assert item and step counts (3 to 4) and word-count caps (30 for solution, 25 for steps, 40 for hero paragraph if exported)
    - _Requirements: 2.3, 4.5, 5.1, 5.3_

- [x] 4. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Wire the page
  - [x] 5.1 Rewrite `src/app/page.tsx`
    - Keep `export const instant = false`, `auth.api.getSession` and `resolveRole`; compute `dashboardPath` once from `DASHBOARD_PATH_BY_ROLE`
    - Render `<main>` with Hero, Problem, Solution, HowItWorks, FinalCta in order, passing `dashboardPath` to Hero and FinalCta
    - Arrow-function `Home` as default export; no `use client`; no pricing, FAQ, privacy or footer
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 7.5, 7.6, 10.1, 10.3, 10.6_

  - [x] 5.2 Write property test for page role-to-path mapping
    - Create `src/app/page.test.tsx`, mocking `@/lib/auth`, `@/lib/authz` and `next/headers` as in existing action tests
    - **Property 2: Resolved role always maps to the matching dashboard path**
    - **Validates: Requirements 7.1, 7.4, 7.5**
    - Cover signed out, each of the three roles, and signed in with unresolved role; assert both CTA instances receive the same path
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_

- [x] 6. Final checkpoint - Ensure all tests pass
  - Run the project's lint, type check and tests. Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 10.6_

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation
- Property tests validate universal correctness properties
- Unit tests validate specific examples and edge cases
- Contrast, heading order and viewport behavior (Requirement 9) are checked manually, not in automated tests

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1"] },
    { "id": 1, "tasks": ["1.2", "2.2", "3.1", "3.2", "3.3", "3.4", "3.5"] },
    { "id": 2, "tasks": ["2.3", "3.6"] },
    { "id": 3, "tasks": ["4"] },
    { "id": 4, "tasks": ["5.1"] },
    { "id": 5, "tasks": ["5.2"] },
    { "id": 6, "tasks": ["6"] }
  ]
}
```
