# Requirements Document

## Introduction

This feature redesigns the marketing home page of Senior Call Shield, served at `/` from `src/app/page.tsx`. The page speaks to Caregivers (family members who look after an older relative) and persuades them to create an account. It consists of five sections in this order: hero, problem, solution, how it works, and final call to action. The problem section cites verifiable statistics from public sources (the U.S. Federal Trade Commission and the FBI Internet Crime Complaint Center), each with a link to its source. Partners (organizations that enroll members) receive at most one small secondary mention.

The page keeps its existing session-aware call-to-action behavior: a role-specific dashboard button when the visitor is signed in, and "Sign in" and "Create an account" links to `/login` and `/login?mode=signup` otherwise. The page does not include pricing, FAQ, privacy or consent content, or a footer.

Implementation follows the workspace rules (Next.js App Router, TypeScript, arrow-function named constants, Tailwind and shadcn/ui, React Server Components by default) and AGENTS.md (the installed Next.js version has breaking changes, so the relevant guide in `node_modules/next/dist/docs/` is read before code is written).

## Glossary

- **Landing_Page**: The marketing home page rendered at the route `/` by `src/app/page.tsx`.
- **Visitor**: Any person who requests the Landing_Page, signed in or not.
- **Caregiver**: A family member who looks after a Senior and is the primary audience of the Landing_Page.
- **Senior**: An older adult whose inbound calls are screened by Senior Call Shield.
- **Partner**: An organization that enrolls members on Senior Call Shield, referenced on the Landing_Page only as a secondary mention.
- **Hero_Section**: The first section of the Landing_Page, containing the headline, supporting text, and primary call-to-action.
- **Problem_Section**: The second section, describing the threat of phone scams against Seniors using cited statistics.
- **Solution_Section**: The third section, describing what Senior Call Shield does about the problem.
- **How_It_Works_Section**: The fourth section, describing the steps from sign-up to protected calls.
- **Final_CTA_Section**: The fifth and last section, repeating the call-to-action.
- **Session_CTA**: The call-to-action control group whose content depends on the Visitor's session and effective role.
- **Dashboard_Button**: The link to the role-specific dashboard shown to a signed-in Visitor who has a resolved role.
- **Sign_In_Link**: The link to `/login` labeled "Sign in".
- **Sign_Up_Link**: The link to `/login?mode=signup` labeled "Create an account".
- **Statistic**: A numeric claim about phone scams or fraud against older adults shown in the Problem_Section.
- **Source_Link**: A hyperlink to the public web page or report from which a Statistic is taken.
- **Approved_Source**: A publication by the U.S. Federal Trade Commission (FTC) or the FBI Internet Crime Complaint Center (IC3).
- **Protection_Number**: The dedicated phone number assigned to a Senior, through which inbound calls are screened.
- **Call_Classification**: The screening outcome for an inbound call: Known, Allowed, Spam, or Fraud.

## Requirements

### Requirement 1: Page Structure

**User Story:** As a Caregiver, I want the page to follow a clear five-part structure, so that I can understand the product and decide to sign up in one scroll.

#### Acceptance Criteria

1. THE Landing_Page SHALL render the Hero_Section, Problem_Section, Solution_Section, How_It_Works_Section, and Final_CTA_Section in that order.
2. THE Landing_Page SHALL render each of the five sections exactly once.
3. THE Landing_Page SHALL render each section as a distinct landmark or heading-led region, with one `h1` in the Hero_Section and one `h2` heading per remaining section.
4. THE Landing_Page SHALL omit pricing, FAQ, and privacy or consent sections.
5. THE Landing_Page SHALL omit a footer.

### Requirement 2: Hero Section

**User Story:** As a Caregiver, I want the hero to tell me what the product does for my family member, so that I know within seconds whether it is relevant to me.

#### Acceptance Criteria

1. THE Hero_Section SHALL display the product name "Senior Call Shield".
2. THE Hero_Section SHALL display a headline addressed to Caregivers that states the outcome of protecting a Senior from scam and unwanted calls.
3. THE Hero_Section SHALL display one supporting paragraph of no more than 40 words describing call screening.
4. THE Hero_Section SHALL display the Session_CTA.

### Requirement 3: Cited Statistics

**User Story:** As a Caregiver, I want to see real, checkable numbers about phone scams against older adults, so that I can trust that the threat is real.

#### Acceptance Criteria

1. THE Problem_Section SHALL display between 2 and 4 Statistics.
2. THE Problem_Section SHALL display, adjacent to each Statistic, the name of the Approved_Source, the reporting year or period of the figure, and a Source_Link.
3. THE Landing_Page SHALL take each Statistic only from an Approved_Source.
4. THE Landing_Page SHALL display each Statistic with the same figure, unit, and population (for example, age group) as stated on the page that the Source_Link targets.
5. THE Problem_Section SHALL include at least one Statistic from the FTC and at least one Statistic from the FBI IC3.
6. WHEN a Visitor activates a Source_Link, THE Landing_Page SHALL open the Approved_Source page in a new browsing context with `rel="noopener noreferrer"`.
7. THE Landing_Page SHALL define the Statistics, their sources, periods, and Source_Links in one typed data structure in `src/app/page.tsx` or a module imported by it.
8. IF a Statistic cannot be confirmed against its Approved_Source page at implementation time, THEN THE Landing_Page SHALL exclude that Statistic.
9. THE Problem_Section SHALL describe each Statistic without claiming causation or precision beyond what the Approved_Source states.

### Requirement 4: Solution Section

**User Story:** As a Caregiver, I want to understand how the product addresses the problem, so that I can judge whether it would protect my relative.

#### Acceptance Criteria

1. THE Solution_Section SHALL describe that inbound calls to a Senior's Protection_Number are screened before they reach the Senior.
2. THE Solution_Section SHALL describe the four Call_Classification outcomes: Known, Allowed, Spam, and Fraud.
3. THE Solution_Section SHALL describe that a Caregiver can review call history and call reports from a dashboard.
4. THE Solution_Section SHALL describe only capabilities that exist in the Senior Call Shield application as documented in `README.md`.
5. THE Solution_Section SHALL present its capabilities as a set of between 3 and 4 items, each with a title and a description of no more than 30 words.

### Requirement 5: How It Works Section

**User Story:** As a Caregiver, I want to see the steps to get started, so that I know how much effort setup takes.

#### Acceptance Criteria

1. THE How_It_Works_Section SHALL present between 3 and 4 numbered steps in an ordered sequence.
2. THE How_It_Works_Section SHALL include a step for creating a Caregiver account, a step for adding a Senior and receiving a Protection_Number, and a step for reviewing screened calls from the dashboard.
3. THE How_It_Works_Section SHALL describe each step with a title and a description of no more than 25 words.
4. THE How_It_Works_Section SHALL render the steps as an ordered list element.

### Requirement 6: Final Call to Action

**User Story:** As a Caregiver, I want a clear final prompt to act, so that I can sign up after reading the page.

#### Acceptance Criteria

1. THE Final_CTA_Section SHALL display a heading and one sentence of supporting text.
2. THE Final_CTA_Section SHALL display the Session_CTA.

### Requirement 7: Session-Aware Call to Action

**User Story:** As a returning user, I want the page to recognize my session, so that I can reach my dashboard without signing in again.

#### Acceptance Criteria

1. WHEN a request carries a valid session and the effective role of the account resolves to Caregiver, Senior, or Partner, THE Session_CTA SHALL render the Dashboard_Button linking to `/caregiver`, `/senior`, or `/partner` respectively.
2. WHEN a request carries a valid session and the effective role resolves to Caregiver, Senior, or Partner, THE Session_CTA SHALL omit the Sign_In_Link and the Sign_Up_Link.
3. WHEN a request carries no valid session, THE Session_CTA SHALL render the Sign_In_Link linking to `/login` and the Sign_Up_Link linking to `/login?mode=signup`.
4. WHEN a request carries a valid session and the effective role does not resolve, THE Session_CTA SHALL render the Sign_In_Link and the Sign_Up_Link.
5. THE Landing_Page SHALL resolve the session and effective role once per request and pass the resulting dashboard path to both instances of the Session_CTA.
6. THE Landing_Page SHALL continue to read the session through `auth.api.getSession` and the role through `resolveRole`, and SHALL continue to export `instant = false`.

### Requirement 8: Partner Mention

**User Story:** As a Partner representative, I want to see that the product supports partner organizations, so that I can find my way in without the page being aimed at me.

#### Acceptance Criteria

1. THE Landing_Page SHALL include at most one Partner mention.
2. THE Landing_Page SHALL render any Partner mention as a single line of text in smaller type than body text, independent of whether a Partner mention is present.
3. WHERE the Partner mention is displayed, THE Landing_Page SHALL place it in the Final_CTA_Section or the Solution_Section and SHALL link it to `/login`.
4. THE Hero_Section, Problem_Section, and How_It_Works_Section SHALL contain no Partner content.

### Requirement 9: Responsive and Accessible Layout

**User Story:** As a Caregiver on any device, I want the page to be readable and usable, so that I can use it on my phone or with assistive technology.

#### Acceptance Criteria

1. THE Landing_Page SHALL lay out each section without horizontal scrolling at viewport widths from 320 px to 1920 px.
2. THE Landing_Page SHALL style content mobile-first using Tailwind CSS breakpoints.
3. THE Landing_Page SHALL give body text and large-text elements a color contrast ratio of at least 4.5:1 and 3:1 respectively against their background.
4. THE Landing_Page SHALL give each link and button an accessible name that describes its destination or action.
5. THE Landing_Page SHALL present headings in a non-skipping hierarchy of `h1` then `h2`, with `h3` used only beneath an `h2`.
6. THE Landing_Page SHALL give each Source_Link a visible indication that it leaves the site.

### Requirement 10: Project Conventions

**User Story:** As a maintainer, I want the page to follow the project's conventions, so that it stays consistent and cheap to render.

#### Acceptance Criteria

1. THE Landing_Page SHALL render as a React Server Component without `use client` in `src/app/page.tsx`.
2. WHERE a section component is extracted, THE Landing_Page SHALL define it as an arrow-function constant with a named export, and SHALL place it in a lowercase-dash directory under `src/components/`.
3. THE Landing_Page SHALL default-export the page component from `src/app/page.tsx` as an arrow-function constant.
4. THE Landing_Page SHALL build its interface from the existing shadcn/ui components in `src/components/ui/` and Tailwind CSS utilities.
5. THE Landing_Page SHALL declare props and data shapes with TypeScript interfaces.
6. THE Landing_Page SHALL compile and pass the project's lint and type checks.
7. THE Landing_Page SHALL introduce no new runtime dependencies.
