# Design Document

## Overview

Public registration currently creates a `User` plus exactly one role profile (`CaregiverProfile` or `PartnerProfile`) and signs the account in immediately (`registerAccount` in `src/app/actions/auth.ts`). This feature adds a required phone number to that form, and gates both Caregiver and Partner dashboards behind an email-verified **and** phone-verified `User` row. Two new outbound integrations are introduced:

- **Resend** sends the verification and welcome emails.
- **Prelude Verify v2 API** (`api.prelude.dev`) creates and checks phone verification codes. Prelude owns code generation, delivery routing, the verification window, and the attempt and check limits (all dashboard-configured); Mabel never sees or stores the code. Checks are by phone number and code, not by verification id.

Everything server-side lives behind `"use server"` actions and one webhook route, following the existing pattern in `auth.ts` (typed `ActionResult`, no partial writes, generic messages on infra failure, never echoing secrets). The verification gate is a server-only check reused by `requireRole` so every existing dashboard entry point is covered without each page needing its own gate logic.

A one-time, heavily guarded CLI script (`scripts/wipe-user-data.ts`) deletes all user-rooted data so verification testing starts from an empty database. It is never invoked by application code, builds, or CI.

## Architecture

```mermaid
flowchart TD
    subgraph Browser
        SignupForm[Sign-up form<br/>login/page.tsx]
        VerifyPage[Verify page<br/>/verify]
    end

    subgraph ServerActions[Server Actions - src/app/actions]
        RegisterAccount[registerAccount]
        SendEmailVerification[sendEmailVerification / resendEmailVerification]
        SendPhoneCode[sendPhoneVerificationCode / resendPhoneVerificationCode]
        CheckPhoneCode[checkPhoneVerificationCode]
    end

    subgraph RouteHandlers[Route Handlers - src/app/api]
        VerifyEmailRoute[GET /api/verify-email]
        PreludeWebhook[POST /api/webhooks/prelude]
    end

    subgraph Lib[src/lib]
        EmailSender[email.ts - Resend client]
        SmsSender[prelude.ts - Prelude client]
        EmailTemplate[email-templates/*.ts - pure render functions]
        VerificationGate[verification-gate.ts]
        RateLimit[verification-rate-limit.ts]
    end

    DB[(Postgres via Prisma)]
    Resend[(Resend API)]
    Prelude[(Prelude Verify v2 API)]

    SignupForm --> RegisterAccount --> DB
    RegisterAccount --> SendEmailVerification
    RegisterAccount --> SendPhoneCode
    SendEmailVerification --> EmailTemplate
    SendEmailVerification --> EmailSender --> Resend
    SendPhoneCode --> SmsSender --> Prelude
    VerifyPage --> SendEmailVerification
    VerifyPage --> SendPhoneCode
    VerifyPage --> CheckPhoneCode --> SmsSender
    VerifyEmailRoute --> DB
    Prelude -.optional signed events.-> PreludeWebhook
    RequireRole[requireRole] --> VerificationGate --> DB
```

### Request flow: registration through verified dashboard access

```mermaid
sequenceDiagram
    actor User
    participant Form as Sign-up form
    participant Action as registerAccount
    participant DB as Postgres
    participant Email as Email_Sender (Resend)
    participant SMS as SMS_Sender (Prelude)
    participant Verify as /verify page
    participant Gate as Verification_Gate

    User->>Form: submits name, email, password, phone, role
    Form->>Action: registerAccount(input)
    Action->>Action: validate + normalize phone (E.164)
    Action->>DB: create User + role profile (atomic)
    Action->>Email: send verification email (fire-and-forget, failure recorded)
    Action->>SMS: create Prelude_Verification (fire-and-forget, failure recorded)
    Action-->>Form: redirect to /verify
    User->>Verify: opens /verify, enters SMS code
    Verify->>SMS: check code
    SMS-->>Verify: success / failure / expired_or_not_found / too_many_checks
    Verify->>DB: mark phone verified (on success)
    User->>Verify: clicks email link
    Verify->>DB: mark email verified, invalidate token
    DB-->>Email: trigger welcome email once both verified
    User->>Gate: GET /caregiver
    Gate->>DB: read emailVerified + phoneVerified
    Gate-->>User: dashboard (verified) or redirect to /verify
```

### Research notes

- **Prelude endpoints and auth**: taken from the Prelude Verify v2 reference (create or retry a verification, check a code) and the verification lifecycle page. Create is `POST https://api.prelude.dev/v2/verification`, check is `POST /v2/verification/check` by target and code, auth is a Bearer API token. The full set of facts, error codes, and the Surge-to-Prelude adaptations are recorded under "Prelude Verify v2 facts used by this design" below. All provider specifics stay behind one `src/lib/prelude.ts` module so a future correction touches one file.
- **Prelude webhook signing**: Prelude signs webhook requests with RSASSA-PSS over the raw body (SHA-256, MGF1 with SHA-256, maximum salt length), Base64URL-encoded and prefixed with `rsassa-pss-sha256=` in `X-Webhook-Signature`, verifiable with a PEM public key from the dashboard. Node's `crypto.verify` with `RSA_PSS_SALTLEN_AUTO` handles this directly. The existing `src/lib/webhook-auth.ts` (HMAC-SHA1 over a signed URL for SignalWire) is not reused, because the schemes differ. Because the scheme is documented, the webhook route is kept as an optional, signed, side-effect-free endpoint.
- **Resend**: no existing integration in this codebase. Resend's email-sending call is a single authenticated POST with `from`, `to`, `subject`, `html`, `text`; the design wraps it in `src/lib/email.ts` behind a `sendEmail` function so the Server Actions never see the Resend SDK/API shape directly, matching how `signalwire.ts` isolates the SignalWire REST calls from the call-flow routes.
- **Design system**: `.kiro/steering/design-system.md` and the two reference mockups in `docs/design/` give the exact token hex values, type stack, and "no gradients / no emoji / no left-border cards" rules that Requirement 5 requires the email template to follow. Email HTML cannot load Google Fonts reliably across clients, so the design maps each design-system font to its web-safe fallback stack (Fraunces → Georgia serif stack, Instrument Sans → system sans stack, JetBrains Mono → ui-monospace stack) and keeps the Fraunces/Instrument Sans *names* only as the first entry in the stack for clients that do support linked fonts.
- **Existing auth pattern**: `registerAccount` in `src/app/actions/auth.ts` already has the full validation → duplicate-check → `createAccount` → profile-create → rollback-on-failure shape this feature extends. The new phone field slots into the same `validateInput`-style pipeline rather than a parallel one.

## Components and Interfaces

### `src/lib/phone.ts` (existing, extended)

No change to its exported signature. `normalizeToE164` is reused as-is for the new required `phoneNumber` field (Req 1.2, 1.3).

### `src/lib/email.ts` (new)

```typescript
export interface SendEmailInput {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

export type SendEmailResult =
  | { ok: true }
  | { ok: false; reason: "config_missing"; variable: string }
  | { ok: false; reason: "send_failed" };

export const sendEmail: (input: SendEmailInput) => Promise<SendEmailResult>;
```

Reads `RESEND_API_KEY` and `RESEND_FROM_EMAIL` lazily inside the function (not at module load, so a missing var during tests never throws at import time — the same pattern `signalwire.ts` uses for its env lookups). A fetch to the Resend API with a 10-second timeout (`AbortSignal.timeout(10_000)`, matching Req 2.8/3.12). Any non-2xx response or timeout maps to `send_failed`; the raw error body is passed through `logError` (`src/lib/log-redaction.ts`) rather than returned to the caller, so a Resend error message can never reach the client (Req 2.2, 7.5).

### `src/lib/prelude.ts` (new, replaces `src/lib/surge.ts`)

```typescript
// Prelude check status values Mabel acts on. Any other value (including the
// psd2-only transaction_missing / transaction_mismatch) is treated as "failure".
export type PreludeCheckStatus = "success" | "failure" | "expired_or_not_found";

export type CreateVerificationResult =
  | { ok: true; verificationId: string; status: "success" | "retry" }
  | { ok: false; reason: "config_missing"; variable: "PRELUDE_API_KEY" }
  | { ok: false; reason: "rate_limited"; code: string; retryAfterSeconds: number }
  | { ok: false; reason: "blocked"; blockReason?: string }
  | { ok: false; reason: "send_failed" };

export type CheckVerificationResult =
  | { ok: true; status: PreludeCheckStatus }
  | { ok: false; reason: "config_missing"; variable: "PRELUDE_API_KEY" }
  | { ok: false; reason: "too_many_checks"; retryAfterSeconds: number }
  | { ok: false; reason: "send_failed" };

export const createPhoneVerification: (e164Number: string) => Promise<CreateVerificationResult>;
export const checkPhoneVerification: (
  e164Number: string,
  code: string,
) => Promise<CheckVerificationResult>;

export const verifyPreludeWebhook: (
  signatureHeader: string | null,
  rawBody: Buffer | string,
  publicKeyPem?: string,
) => boolean;
```

`createPhoneVerification` posts to `https://api.prelude.dev/v2/verification` with `{ target: { type: "phone_number", value }, options: { code_size: 6 } }` and the Bearer token (Req 3.2). `checkPhoneVerification` posts to `https://api.prelude.dev/v2/verification/check` with `{ target: { type: "phone_number", value }, code }` (Req 3.5). Both read `PRELUDE_API_KEY` lazily and return `config_missing` without a network call when absent (Req 8.3). The create response status maps as follows: `success` and `retry` return `ok: true` with the `vrf_...` id; `shadow_blocked` is treated as `success`; `blocked` and `challenged` return `reason: "blocked"` carrying only the Prelude `reason` code (Req 3.11). A 429 whose `code` is `rate_limited`, `premature_retry`, `too_many_attempts`, or `too_many_checks` returns `rate_limited` with `Retry-After` parsed to whole seconds (Req 3.10); on a check, 429 `too_many_checks` returns `too_many_checks` instead (Req 3.7). Every other non-2xx, malformed body, or timeout returns `send_failed` (Req 3.12). Logging passes only the verification id and the check status through `logError`; the code and the full phone number never reach any logging call (Req 3.3, 3.14).

`verifyPreludeWebhook` strips the `rsassa-pss-sha256=` prefix from `X-Webhook-Signature`, Base64URL-decodes the remainder, and calls Node's `crypto.verify("sha256", rawBody, { key: publicKeyPem, padding: RSA_PKCS1_PSS_PADDING, saltLength: RSA_PSS_SALTLEN_AUTO }, signature)` over the raw request body bytes (Req 3.16). A missing header, a missing prefix, or any thrown error returns `false`. The scheme has no timestamp, so there is no staleness check.

### Prelude Verify v2 facts used by this design

Recorded from docs.prelude.so (create or retry a verification, check a code, verification lifecycle, webhook pages):

- **Base URL and auth**: `https://api.prelude.dev`; Bearer API token only. There is no account id.
- **Create**: `POST /v2/verification`. Required body field is `target` (`type`: `phone_number` or `email_address`; `value`). Optional `options` include `code_size` (4 to 8, default from the dashboard), `method` (`auto`, `voice`, `message`), `locale`, `callback_url`, `template_id`, and `preferred_channel`. The response is 200 with `id` (`vrf_...`), `status`, optional `reason` and `risk_factors` (only when blocked), `method`, `channels`, `metadata`, `request_id`, and `carrier_information`.
- **Create statuses**: `success` (new window), `retry` (new attempt in the existing window), `challenged`, `blocked`, `shadow_blocked`. Blocked reasons: `expired_signature`, `in_block_list`, `invalid_phone_line`, `invalid_phone_number`, `invalid_signature`, `repeated_attempts`, `suspicious`.
- **Retry semantics**: a create for the same number inside an open window is a retry and returns the same verification id with status `retry`. On a retry only `method`, `preferred_channel`, `code_size`, and `custom_code` apply; `callback_url` and `correlation_id` are fixed by the first request. The window ends on a correct check, the maximum attempts or checks, or expiry (typically a few minutes, configurable in the dashboard). After a successful check the next create opens a new window.
- **Check**: `POST /v2/verification/check` with `target` and `code`. 200 response has `status` of `success`, `failure`, `expired_or_not_found`, `transaction_missing`, or `transaction_mismatch` (the last two are PSD2-only and ignored), plus `id` and `request_id`. Check is by target, not by verification id.
- **Errors**: body is `{ code, message, type, request_id, param }`. 400 for invalid input (for example `invalid_phone_number`). 429 carries `Retry-After` and `X-Should-Retry`, with codes `rate_limited` (throughput), `premature_retry` (retry before the minimum delay), `too_many_attempts` (retries used up), and `too_many_checks` (checks used up). For `too_many_attempts` and `too_many_checks`, `Retry-After` is the time left in the window, and a correct code also returns the error once checks are used up. The docs list no opt-out or "number blocked" error code; Prelude signals refusal through the create response status `blocked`.
- **Webhooks**: optional, enabled per request with `options.callback_url`. Events are `verify.authentication`, `verify.attempt`, and `verify.delivery_status`. Delivery is at least once and unordered, and the endpoint must return 2xx within 5 seconds. Prelude signs requests only after a signing key is generated in the dashboard; the `X-Webhook-Signature` header is `rsassa-pss-sha256=` plus a Base64URL RSASSA-PSS signature (SHA-256, MGF1 with SHA-256, maximum salt length) over the raw body. The dashboard provides a PEM SPKI public key for verification. Prelude also publishes source IPs (34.252.67.209, 52.30.192.161, 34.248.153.151), which Mabel does not enforce.

### Adaptations where Prelude has no Surge equivalent

| Surge concept | Prelude adaptation | Requirement |
| --- | --- | --- |
| `already_verified` check result | Answered from Mabel's own `phoneVerified` flag without calling Prelude. A repeated check after success would return `expired_or_not_found`. | 3.5 |
| Check by verification id | Check by target (E.164 number) and code. The stored `preludeVerificationId` is kept for audit and for the local "exhausted" lookup, not sent in the check. | 3.5 |
| `exhausted` result after 3 attempts | 429 `too_many_checks`; limit is dashboard-configured. Local row marked `exhausted`; resend is allowed after `Retry-After`. | 3.7 |
| New verification per resend | A resend inside the window is a Prelude retry returning the same id. The local row is reused when the id matches; otherwise the old row is marked `superseded`. | 3.8 |
| `destination_rate_limit` | `rate_limited`, `premature_retry`, `too_many_attempts`, and `too_many_checks` on create, all surfaced with `Retry-After`. | 3.10 |
| `opted_out` with a Surge message | Create status `blocked` or `challenged`. Mabel shows its own fixed message and offers email and support, since Prelude supplies no user-facing text. | 3.11 |
| Fixed 10-minute expiry and 3 attempts | Dashboard-configured window and limits. | 3.4, 3.7 |
| Standard Webhooks HMAC with timestamp | RSASSA-PSS public-key signature with no timestamp. | 3.16 |

### `src/lib/email-templates/` (new)

Three pure functions, each `(props) => { subject, html, text }`, with no I/O:

```typescript
// verification-email.ts
export interface VerificationEmailProps {
  readonly recipientName: string;
  readonly verificationUrl: string;
  readonly expiresInHours: number;
}
export const renderVerificationEmail: (props: VerificationEmailProps) =>
  { subject: string; html: string; text: string };

// welcome-email.ts
export interface WelcomeEmailProps {
  readonly recipientName: string;
  readonly dashboardUrl: string;
}
export const renderWelcomeEmail: (props: WelcomeEmailProps) =>
  { subject: string; html: string; text: string };
```

Both delegate markup assembly to a shared `src/lib/email-templates/layout.ts` (`renderEmailLayout({ eyebrow, heading, bodyHtml, ctaLabel, ctaUrl, footerNote })`) so the design-system chrome (lamp motif, pill button, token colors, font stacks) is written once. HTML escaping of `recipientName` happens inside `layout.ts` via a small `escapeHtml` helper (Req 5.13) — every string interpolated into HTML passes through it; nothing is ever template-interpolated raw.

### `src/app/actions/verification.ts` (new)

Server actions, mirroring the style of `src/app/actions/auth.ts` (typed results, no raw exceptions escaping `"use server"`):

```typescript
export type VerificationActionResult =
  | { ok: true }
  | { ok: false; message: string };

export const resendVerificationEmail: () => Promise<VerificationActionResult>;
export const sendPhoneVerificationCode: () => Promise<VerificationActionResult>;
export const checkPhoneVerificationCode: (code: string) => Promise<VerificationActionResult>;
export const getVerificationStatus: () => Promise<{
  emailVerified: boolean;
  phoneVerified: boolean;
  maskedPhone: string; // last 4 digits only, Req 5.11 style masking reused for the UI
}>;
```

Every action first reads the session (`auth.api.getSession`) and operates only on that session's own `User` row — there is no account-id parameter an attacker could substitute, which satisfies Req 7.3/7.4 by construction rather than by an explicit cross-account check.

`sendPhoneVerificationCode` / `resendVerificationEmail` first consult `src/lib/verification-rate-limit.ts`:

```typescript
export const checkAndRecordSend: (
  channel: "email" | "sms",
  key: string, // userId for email, e164Number for sms per Req 3.8 wording
) => Promise<{ allowed: true } | { allowed: false; retryAfterSeconds?: number }>;
```

Implemented as a count of rows created in the last 60 minutes in the new `VerificationSendLog` table (see Data Models) rather than an in-memory counter, so the limit survives server restarts and holds across concurrent requests (enforced by a DB read-then-write inside a short transaction).

### `src/app/api/verify-email/route.ts` (new)

`GET` route handler (not a Server Action, because it is reached from an emailed link, possibly without an existing session cookie flow — matching why `/post-auth` is a route handler rather than a server component per `src/app/post-auth/route.ts`'s own comment). Looks up the token's hash in `Verification` (Better Auth's existing generic table, reused — see Data Models), checks expiry, marks the owning `User.emailVerified = true` within a transaction that also invalidates the token, and redirects to `/verify?email=confirmed` or `/verify?email=invalid`.

### `src/app/api/webhooks/prelude/route.ts` (new, optional path)

`POST` handler. **Decision: keep the route, because Prelude documents a signature scheme.** The feature does not need it, since verification is check-driven: the `/v2/verification/check` response is the only thing that marks a phone verified, and the route performs no database writes. It exists so delivery events can be authenticated if the owner turns them on later. The route is active only when `PRELUDE_WEBHOOK_SECRET` is set. That variable holds the PEM public key (SPKI) from the Prelude dashboard (Verify API, Configure, Webhooks), not a shared secret, and may be stored with `\n` escapes that the route expands. `createPhoneVerification` sends `options.callback_url` (built from `APP_BASE_URL`) only when the variable is set, so a deployment without it never receives events. When the variable is unset, the route returns `503` and logs a configuration failure naming it (Req 8.4). With it set, the route returns `401` for a missing, malformed, or non-verifying `X-Webhook-Signature` (Req 3.16) and `200` otherwise within the 5-second limit. Duplicate and out-of-order delivery are harmless because the route stores nothing. Dropping the route and the variable entirely is a valid alternative if the owner never wants events; only task 11.5 and Requirements 3.16 and 8.4 would change.

### `src/lib/verification-gate.ts` (new)

```typescript
export type VerificationGateResult =
  | { status: "verified" }
  | { status: "unverified" }
  | { status: "exempt" } // Senior accounts
  | { status: "error" };

export const checkVerificationGate: (userId: string, role: Role) => Promise<VerificationGateResult>;
```

`requireRole` (`src/lib/require-role.ts`) is extended to call this after resolving the role: Senior short-circuits to `"exempt"` without a query (Req 4.6); Caregiver/Partner read `emailVerified` and the new `phoneVerified` column directly from `prisma.user`. A database error maps to `"error"`, which `requireRole` turns into the generic `redirect` + message path (Req 4.7) rather than ever defaulting to allow access — fail closed.

### `src/app/verify/page.tsx` (new)

A server component gated only by "has a session" (any role, including an unverified one — this is the one dashboard-adjacent page an unverified Caregiver/Partner *can* reach). Renders verification status (`getVerificationStatus`), a "Resend email" button, a phone code entry form, and a "Text me a new code" button. Senior accounts never reach this page because nothing links them to it and `checkVerificationGate` always exempts them.

### `src/app/login/page.tsx` (modified)

Adds the required "Phone number" field to the sign-up form (role-independent — Req 1.8 says both Caregiver and Partner see it, unlike today's Caregiver-only contact-number field). On success, redirects to `/verify` instead of straight to the dashboard (Req 4.1). Reuses the existing `inputClass`/`Label`/`Input` pattern already in the file.

### `src/app/actions/auth.ts` (modified)

`RegisterAccountInput.contactNumber` becomes `phoneNumber: string` (required, both roles). `registerAccount`:

1. Normalizes `phoneNumber` before any write (reuses `normalizeToE164`); empty/invalid returns the field errors from Req 1.3/1.4.
2. Checks the "already verified" collision (Req 1.5) via a new `emailAlreadyRegistered`-style lookup: `prisma.user.findFirst({ where: { verificationPhoneNumber: e164, phoneVerified: true } })`.
3. Stores `phoneNumber` on `User.verificationPhoneNumber` with `phoneVerified: false` (Req 1.7); for Caregivers, also creates the `CaregiverContactNumber` row from the same E.164 value in the same Prisma nested-create the code already uses for `contactNumbers` (Req 1.6) — the UI no longer collects a second, separate contact number at sign-up.
4. After the account + profile transaction commits, fires `sendEmailVerification` and `createPhoneVerification` calls (via the new `verification.ts` actions' internal helpers) best-effort: a failure here does not roll back the account (Req 2.8, 3.12) and is surfaced only as "pending" state on `/verify`.
5. Returns `{ ok: true }`; the caller (`login/page.tsx`) redirects to `/verify`.

### `scripts/wipe-user-data.ts` (new)

A standalone CLI (`tsx scripts/wipe-user-data.ts --confirm=<db-name> [--remote-target=<host>] [--production-confirm=<phrase>] [--dry-run] [--include-reference-data]`), never wired into any `npm` lifecycle script, build step, or Docker entrypoint (Req 9.8). On start it connects with the same `prisma` client the app uses (reading `DATABASE_URL`/`DATABASE_URL_POOLED` already loaded into `process.env` — it does not open `.env` itself, satisfying Req 9.12 and the workspace secrets rule), prints the parsed host/dbname (password stripped from the connection string before printing) and a row count per table, then requires typed confirmation before deleting anything, all inside one `prisma.$transaction` (Req 9.1, 9.2, 9.5).

## Data Models

### `User` (Prisma model, extended)

```prisma
model User {
  id                     String    @id
  name                   String
  email                  String    @unique
  emailVerified          Boolean   @default(false)
  image                  String?
  username               String?   @unique
  verificationPhoneNumber String?  // E.164; required for Caregiver/Partner, null for Senior
  phoneVerified          Boolean   @default(false)
  createdAt              DateTime  @default(now())
  updatedAt              DateTime  @updatedAt
  sessions               Session[]
  accounts               Account[]

  caregiverProfile       CaregiverProfile?
  seniorProfile           SeniorProfile?
  partnerProfile          PartnerProfile?
  phoneVerifications      PhoneVerification[]
  verificationSendLogs    VerificationSendLog[]

  @@index([verificationPhoneNumber])
  @@map("user")
}
```

`verificationPhoneNumber` is nullable at the column level because Senior accounts (created by a Caregiver, Req scope note) never populate it; application code enforces "required" only for public Caregiver/Partner registration (Req 1.1).

### `Verification` (Prisma model, existing, reused)

Better Auth's existing generic `Verification` table (`identifier`, `value`, `expiresAt`) already matches what Req 2 needs for the email link: `identifier` holds the `User.id`, `value` holds the SHA-256 hash of the 128-bit random token (Req 2.3, 2.4), `expiresAt` is set 24 hours out. No schema change — the email-verification flow is implemented entirely in `src/app/actions/verification.ts` and `src/app/api/verify-email/route.ts` using this existing table, the same way Better Auth itself uses it for its own flows. A `type` discriminator is not needed because the only consumer of rows with this `identifier` shape is this feature.

### `PhoneVerification` (Prisma model, new)

```prisma
model PhoneVerification {
  id               String   @id @default(cuid())
  userId           String
  user             User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  preludeVerificationId String @unique // Prelude's vrf_... id
  status           String   // "pending" | "verified" | "superseded" | "exhausted" | "expired"
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt

  @@index([userId, status])
  @@map("phone_verification")
}
```

Stores exactly what Req 3.3 allows: the Prelude verification id, its status, and its creation time — never the code. `status` moves `pending` → `verified` on a successful check, or → `superseded` when a resend returns a different verification id (Req 3.8), or → `exhausted` when Prelude returns 429 `too_many_checks` on a check (Req 3.7, which also stops further checks against it). Because Prelude returns the same id for a retry inside an open window, a resend with an unchanged id updates the existing row (attempt time and status) instead of inserting, which keeps the unique index valid.

### `VerificationSendLog` (Prisma model, new)

```prisma
model VerificationSendLog {
  id        String   @id @default(cuid())
  userId    String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  channel   String   // "email" | "sms"
  sentAt    DateTime @default(now())

  @@index([userId, channel, sentAt])
  @@map("verification_send_log")
}
```

One row per send attempt that actually reached Resend/Prelude (not per click of "resend" — a request rejected by the rate limit itself writes no row). `checkAndRecordSend` counts rows where `sentAt > now() - 60 minutes` for the `(userId, channel)` pair (email) or joins through `verificationPhoneNumber` (sms, per Req 3.8's "per Verification_Phone_Number" wording) before deciding to allow and insert.

### Migration

One new migration adds `verificationPhoneNumber`, `phoneVerified` to `user`, and creates `phone_verification` and `verification_send_log`. Existing rows get `phoneVerified = false` and `verificationPhoneNumber = NULL` by the column defaults; because of Requirement 9 (the one-time wipe), by the time this feature ships to the target environment the `user` table is expected to be empty anyway, so no backfill script is needed — but the migration itself must not depend on that, since `prisma migrate deploy` must not fail against any pre-existing data.

### Provider swap migration (Surge to Prelude)

The migration above (`20261113000000_phone_email_verification`) is already applied and MUST NOT be edited. The provider swap adds a second, new migration that renames the column in place so existing rows keep their data:

```sql
ALTER TABLE "phone_verification" RENAME COLUMN "surgeVerificationId" TO "preludeVerificationId";
ALTER INDEX "phone_verification_surgeVerificationId_key" RENAME TO "phone_verification_preludeVerificationId_key";
```

The index name matches the applied migration's SQL. Stored values are Surge ids (`vfn_...`) for any pre-existing row; they are audit-only and never sent to Prelude, so they need no conversion. In `schema.prisma` the field is renamed to `preludeVerificationId` without a `@map`, so the Prisma field and column names match. The column is not dropped and re-created, and there is no data copy.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Acceptance criteria testing prework


See the prework analysis above for the full per-criterion classification. The properties below consolidate that analysis: redundant properties (e.g. the four separate design-token/font/button/motif checks in Requirement 5, or the three separate rate-limit checks in Requirements 3.8/3.9/7.2) are merged into one comprehensive property each, and properties already covered by existing code (`normalizeToE164` idempotence, already property-tested in `src/lib/phone.property.test.ts`) are referenced rather than duplicated.

### Property 1: Invalid phone input is rejected with no write

*For any* string that `normalizeToE164` cannot resolve to a valid E.164 number (including empty and whitespace-only strings), submitting it as the registration `phoneNumber` SHALL return a field error on `phoneNumber` (`"Enter a valid phone number"`, or `"Phone number is required"` for empty/whitespace input) and SHALL create no `User` row.

**Validates: Requirements 1.3, 1.4**

### Property 2: Duplicate verified phone number is rejected

*For any* E.164 phone number already stored on a `User` with `phoneVerified: true`, registering a new account with that same normalized number SHALL be rejected with the `phoneNumber` field error `"This phone number is already registered"` and SHALL create no new `User` row.

**Validates: Requirements 1.5**

### Property 3: Caregiver registration writes phone number atomically with a verified flag of false

*For any* valid phone number and valid registration input, a successful Caregiver registration SHALL result in `User.verificationPhoneNumber` equal to the normalized number, `User.phoneVerified` equal to `false`, and exactly one primary `CaregiverContactNumber` row equal to the same number — all three created in the same write, so that if the write is interrupted none of them exist.

**Validates: Requirements 1.6, 1.7**

### Property 4: Exactly one verification email is sent on successful registration

*For any* successful registration, the `Email_Sender` SHALL be invoked exactly once with `to` equal to the registered email address.

**Validates: Requirements 2.1**

### Property 5: Verification tokens are hashed, unpredictable, and time-bounded

*For any* number of generated `Verification_Token`s, each stored `Verification.value` SHALL never equal the raw token (it is a hash), no two generated raw tokens SHALL collide, and each `Verification.expiresAt` SHALL be set to 24 hours after its `createdAt`.

**Validates: Requirements 2.3, 2.4**

### Property 6: Opening a verification link is correct for every token state

*For any* `Verification_Token` in the state `{valid-unexpired, expired, already-used, unknown}`, opening the verify-email link SHALL mark `User.emailVerified = true` and invalidate the token if and only if the state is `valid-unexpired`; for every other state the Account SHALL be unchanged and the registrant SHALL see an invalid-or-expired message with a resend offer.

**Validates: Requirements 2.5, 2.6**

### Property 7: Resending an email invalidates prior tokens and issues exactly one new one

*For any* Account with zero or more outstanding unused `Verification_Token`s, requesting a new verification email SHALL invalidate every prior unused token for that Account and SHALL result in exactly one new valid token and one new sent email.

**Validates: Requirements 2.7**

### Property 8: A Resend failure never changes the Account and never leaks the API key

*For any* simulated Resend error response or timeout, the Account SHALL be left unchanged, and no captured log line or value returned to the client SHALL contain the configured `RESEND_API_KEY` or `RESEND_FROM_EMAIL` value.

**Validates: Requirements 2.2, 2.8**

### Property 9: Re-opening a link for an already-verified email issues no new token

*For any* Account whose email is already verified, opening any verification link for that Account SHALL show the already-verified confirmation and SHALL NOT create a new `Verification` row.

**Validates: Requirements 2.9**

### Property 10: Exactly one Prelude verification is created per registration, when configured

*For any* successful registration with `PRELUDE_API_KEY` set, the `SMS_Sender` SHALL create exactly one `Prelude_Verification` for the registered phone number; the stored `PhoneVerification` row SHALL record only the Prelude verification id, status, and creation time, and SHALL NOT store or log the submitted code regardless of its value.

**Validates: Requirements 3.1, 3.3**

### Property 11: Prelude check statuses map to verification state correctly

*For any* Prelude check status in `{success, failure, expired_or_not_found, transaction_missing, transaction_mismatch}`, `User.phoneVerified` SHALL become (or remain) `true` if and only if the status is `success`; for every other status the Account SHALL be unchanged and the registrant SHALL see `"That code is incorrect or has expired"`. *For any* submitted code on an Account whose `phoneVerified` is already `true`, the action SHALL report success and make no Prelude request.

**Validates: Requirements 3.5, 3.6, 10.4**

### Property 12: An exhausted verification accepts no further checks

*For any* `PhoneVerification` whose status is `exhausted` (set when Prelude returns 429 `too_many_checks`), every subsequent `checkPhoneVerificationCode` call SHALL be rejected locally without calling Prelude, regardless of the code submitted, until a new send creates or reuses a non-exhausted row.

**Validates: Requirements 3.7**

### Property 13: Resend rate limits hold per channel and per key, across any request sequence

*For any* channel in `{email, sms}` and any sequence of resend requests within a 60-minute window for the same key (`User.id` for email, `verificationPhoneNumber` for sms), at most 3 requests in that window SHALL reach the provider; every request beyond the 3rd within the window SHALL be rejected with the fixed "too many codes" message and SHALL make no network call.

**Validates: Requirements 3.8, 3.9, 7.2, 10.5**

### Property 14: Prelude rate-limit responses surface the right wait window

*For any* Prelude 429 response on create whose `code` is one of `rate_limited`, `premature_retry`, `too_many_attempts`, or `too_many_checks` and that carries a `Retry-After` value, the action SHALL surface that same wait, in seconds, to the caller, and a resend attempted before that window elapses SHALL still be blocked.

**Validates: Requirements 3.10**

### Property 15: Unexpected Prelude failures never throw and never change the Account

*For any* simulated Prelude error response or timeout other than the handled 429 codes and the `blocked`/`challenged` create statuses, the `SMS_Sender` SHALL return a typed failure (never throw), the Account SHALL be left unchanged, and the registrant SHALL see the resend-with-generic-message state.

**Validates: Requirements 3.12**

### Property 16: No Prelude call is made while unconfigured

*For any* registration or resend attempt while `PRELUDE_API_KEY` is unset, no network request SHALL be made to Prelude, `phoneVerified` SHALL remain `false`, and the registrant SHALL see a pending-verification state.

**Validates: Requirements 3.13, 8.3**

### Property 17: Logs and responses never contain the code or more than 4 digits of the phone number

*For any* generated 6-digit code and E.164 phone number passed through `createPhoneVerification` or `checkPhoneVerification`, every captured log line SHALL contain neither the full code nor the full phone number, and any phone number surfaced to the client SHALL show only its last 4 digits.

**Validates: Requirements 3.14, 5.11**

### Property 18: Prelude webhook signatures verify correctly and reject tampering

*For any* generated RSA key pair and raw body, a signature produced with RSASSA-PSS (SHA-256, MGF1 with SHA-256, maximum salt length), Base64URL-encoded and prefixed with `rsassa-pss-sha256=`, SHALL verify against the matching public key; for any single-character mutation to the body or the signature, for any different public key, and for a missing header or a header without the prefix, the same check SHALL fail. The scheme carries no timestamp, so there is no staleness check.

**Validates: Requirements 3.16**

### Property 19: The verification gate allows access only when both checks are true, and never on stale client state

*For any* `(emailVerified, phoneVerified)` boolean pair read from the database for a Caregiver or Partner account, the `Verification_Gate` SHALL allow dashboard access if and only if both are `true`; a client-supplied cookie or header claiming verified status SHALL have no effect on this decision.

**Validates: Requirements 4.2, 4.3, 4.5**

### Property 20: Senior accounts are always exempt

*For any* Senior account regardless of its verification columns, the `Verification_Gate` SHALL always allow dashboard access.

**Validates: Requirements 4.6**

### Property 21: A gate read failure always denies access

*For any* simulated database failure while the `Verification_Gate` reads verification state, access SHALL be denied and the generic message `"Something went wrong. Please try again."` SHALL be shown — never fail open.

**Validates: Requirements 4.7**

### Property 22: Email template structural and content invariants hold for all generated input

*For any* generated recipient name, link, and expiry passed to `renderVerificationEmail` or `renderWelcomeEmail`, the rendered HTML SHALL: use only the Design_System hex tokens as inline colors; set headings in the Fraunces/serif-fallback stack and body text in the Instrument Sans/sans-serif-fallback stack; render the primary call to action as a pill-shaped, min-height-44px, navy-background button; include the amber lamp motif and a JetBrains-Mono/monospace-fallback eyebrow label; contain no gradient background, no emoji, and no left-border accent card; give every `<img>` a non-empty `alt` attribute; and include the fixed strings for the 24-hour expiry, the "if you didn't register" notice, and the product name "Mabel".

**Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.9, 5.10, 10.1**

### Property 23: Plain-text alternative always contains the link and expiry

*For any* generated link and expiry, the returned plain-text body SHALL contain that exact link and a textual statement of the expiry duration.

**Validates: Requirements 5.7**

### Property 24: Email rendering is a pure function

*For any* two calls to `renderVerificationEmail` or `renderWelcomeEmail` with identical props, the returned `{ subject, html, text }` SHALL be deep-equal.

**Validates: Requirements 5.12**

### Property 25: Recipient names are always HTML-escaped

*For any* recipient name containing `<`, `>`, `&`, `"`, or `'`, the rendered HTML body SHALL contain no unescaped occurrence of that character from the name that could break out of its surrounding text context.

**Validates: Requirements 5.13, 10.2**

### Property 26: The welcome email fires exactly once, only on the completing transition

*For any* ordering of the two verification events (email-first-then-phone, or phone-first-then-email) applied to an account, the welcome email SHALL be sent exactly once, triggered only by the event that completes both, never by the first event alone and never more than once for the same account.

**Validates: Requirements 6.1**

### Property 27: The welcome email links to the correct role dashboard

*For any* role in `{caregiver, partner}` and any configured `APP_BASE_URL`, the rendered welcome email's dashboard link SHALL equal `APP_BASE_URL` concatenated with that role's dashboard path.

**Validates: Requirements 6.2**

### Property 28: A welcome-email send failure never un-verifies the account or surfaces an error

*For any* simulated welcome-email send failure, `User.emailVerified` and `User.phoneVerified` SHALL remain `true`, and the response shown to the registrant SHALL contain no indication of the failure.

**Validates: Requirements 6.3**

### Property 29: Verification actions require the caller's own session

*For any* verification action invoked with no active session, the action SHALL be rejected and SHALL make no change to any Account.

**Validates: Requirements 7.3**

### Property 30: Verification links always use the configured app origin

*For any* generated token and any configured `APP_BASE_URL`, the constructed verification link's origin SHALL equal `APP_BASE_URL` exactly, independent of request headers such as `Host` or `X-Forwarded-Host`.

**Validates: Requirements 7.6**

### Property 31: Missing email configuration fails closed without a network call

*For any* subset of `{RESEND_API_KEY, RESEND_FROM_EMAIL}` that is unset, `sendEmail` SHALL return a `config_missing` failure naming one of the missing variables and SHALL make no network request.

**Validates: Requirements 8.2**

### Property 32: The secrets redaction invariant holds across every failure path in this feature

*For any* injected secret-shaped value (API key, verification code, verification token, webhook secret) flowing through a simulated failure in email sending, phone verification, or webhook handling, no captured log line, thrown message, or client-visible response SHALL contain that value.

**Validates: Requirements 2.2, 3.3, 3.14, 7.5**

### Property 33: The wipe script deletes exactly the configured tables and nothing else, atomically

*For any* randomly seeded set of rows across the `user` table and its dependents, running the Data_Wipe_Script against a test database with a valid confirmation SHALL leave all of those tables empty while leaving `retention_config` and `processed_webhook_event` untouched unless the include-reference-data flag is passed; if a failure is injected partway through the deletion sequence, the database SHALL be left byte-for-byte unchanged (the transaction rolls back).

**Validates: Requirements 9.1, 9.2, 9.10**

### Property 34: The wipe script's confirmation gates hold for every invalid combination

*For any* confirmation string that is empty or does not match the Target_Database name, and for any production/remote-host flag combination short of the one combination the requirements allow, the script SHALL exit non-zero and delete no data.

**Validates: Requirements 9.4, 9.6, 9.7**

### Property 35: The wipe script's startup banner never prints the password and always prints accurate counts

*For any* `DATABASE_URL`-shaped connection string containing a password, the printed startup banner SHALL contain the host and database name but never the password substring, and SHALL print one row-count line per table scheduled for deletion that matches the actual pre-run count.

**Validates: Requirements 9.5**

### Property 36: Dry-run never changes data but reports the same counts a real run would

*For any* seeded fixture, running the script with `--dry-run` SHALL leave every table's row count unchanged and SHALL print the same per-table counts a non-dry-run invocation would have deleted.

**Validates: Requirements 9.11**

### Property 37: The completion summary matches what was actually deleted

*For any* seeded fixture, after a successful (non-dry-run) run the printed per-table deleted-row counts SHALL equal the actual pre-run counts for each affected table, and the summary SHALL confirm the `user` table is empty.

**Validates: Requirements 9.9**

Not independently tested as properties (see prework for reasoning): Requirements 1.1 (subsumed by Property 1), 1.8, 3.2, 3.4 (external to Mabel), 3.11, 3.15, 4.1, 4.4, 7.1, 7.4, 8.1, 9.3 (folded into Property 34), 9.8, 9.12, 10.3 (already covered by `src/lib/phone.property.test.ts`), 10.6, 10.7, and 5.6/5.8 which are handled as a fixed-width/fixed-contrast example check rather than a generated-input property.

## Error Handling

- **Validation errors** (missing/invalid phone, duplicate email/phone/username) follow the existing `ActionResult` shape in `src/app/actions/auth.ts`: a typed `{ ok: false, field, message }` returned before any write, never a thrown exception.
- **Provider errors** (Resend, Prelude) are caught at the lib boundary (`src/lib/email.ts`, `src/lib/prelude.ts`) and converted to a closed set of typed failure reasons; the Server Actions in `verification.ts` map each reason to one of the fixed user-facing messages from Requirements 2–3 and never pass through a raw provider error string or stack trace. This mirrors how `createAccount` in `auth.ts` already collapses non-`APIError` failures to `GENERIC_FAILURE_MESSAGE`.
- **Timeouts**: every outbound Resend/Prelude call uses `AbortSignal.timeout(10_000)`; a timeout is indistinguishable from a generic provider failure to the caller (same typed `send_failed` reason), which keeps the Server Action logic branch-free on "was it a timeout or a 500".
- **Database failures** inside the verification gate fail closed (`Property 21`): an exception from `prisma.user.findUnique` is caught in `checkVerificationGate`, mapped to `{ status: "error" }`, and `requireRole` redirects with the generic message rather than defaulting to either role dashboard.
- **Partial-write prevention**: registration's phone-number write, Caregiver profile, and contact-number row are created in the same Prisma nested-create/transaction already used for the existing atomic profile write; a failure anywhere in that call triggers the existing orphan-account rollback (`prisma.user.delete`) before returning the generic failure message.
- **Rate-limit errors** (Requirement 3.8/3.9/7.2) are checked before any provider call, so a rejected resend never touches Resend/Prelude and never writes a `VerificationSendLog` row (only accepted sends are logged, keeping the 60-minute count accurate under retries).
- **Webhook rejection**: an invalid or missing Prelude webhook signature, or a missing `PRELUDE_WEBHOOK_SECRET`, returns a `401`/`503` from the route handler without touching the database, following the same posture as the existing `verifyWebhookToken`/`verifySignalwireSignature` checks in `src/lib/webhook-auth.ts`.
- **Wipe script errors**: any failure during the delete transaction rolls back automatically (Prisma `$transaction`); any failure during a pre-flight check (confirmation mismatch, disallowed host, missing production phrase) exits non-zero before the transaction opens, so no partial deletion state is ever possible.

## Testing Strategy

**Property-based testing is appropriate for this feature.** The registration, verification-state-machine, template-rendering, rate-limiting, signature-verification, and data-wipe logic are all pure functions or deterministic state transitions over a large input space (arbitrary strings, phone numbers, timestamps, boolean combinations, and fixture row counts), which is exactly the shape PBT is suited for. External provider wire formats (Requirement 3.2's exact Prelude request shape, Requirement 3.11's `blocked` and `challenged` handling) are fixed, non-varying contracts and are covered by unit tests instead.

- **Library**: `fast-check` (already a dev dependency; used by the existing `*.property.test.ts` files in `src/lib` and `scripts/`).
- **Iterations**: every property test runs a minimum of 100 iterations (`fc.assert(fc.property(...), { numRuns: 100 })` or higher where the input space is small, e.g. the four-way result-mapping property, where `fc.assert` is still used with an explicit arbitrary enumerating the finite domain to keep the "100 iterations" convention meaningful).
- **Tagging**: each property test file includes a comment immediately above the test in the form `// Feature: registration-phone-email-verification, Property {number}: {property title}`, matching the convention already used in files like `src/lib/phone.property.test.ts`.
- **Fakes, not real providers** (Requirement 10.6): `src/lib/email.ts` and `src/lib/prelude.ts` each export their `fetch`-calling internals behind a narrow interface so tests inject a fake implementing `{ status, json/text }` without a network call — the same shape `src/lib/signalwire.test.ts` already uses for SignalWire. No test suite run ever sends real email or SMS.
- **Database for property tests**: properties that touch Prisma (atomic writes, rate-limit counts, the gate, the wipe script) run against the test-time database already used by this repo's Prisma-backed tests (see `scripts/seed-demo.test.ts`, `scripts/stripe-setup.test.ts` for the existing pattern) — never against the `DATABASE_URL` naming the real `.env` database (Requirement 10.7). The wipe script's own tests additionally assert the script refuses to run unless given an explicit, mismatched-by-design confirmation target so a test run can never accidentally wipe a real database even if misconfigured.
- **Unit/example tests** cover: the sign-up form's phone field rendering for both roles (5.1/1.8-style structural check), the exact Prelude request URL/header/body shape for create and check (3.2, 3.5), the `blocked` and `challenged` scenario (3.11), the `too_many_checks` scenario (3.7), the fixed `.env.example` content (8.1), the fixed-token-pair contrast ratios and 375px layout check (5.6, 5.8), the "no lifecycle script references the wipe script" static assertion (9.8), and the "wipe script never reads `.env`" static assertion (9.12).
- **Integration-style tests**: `/verify` page wiring (resend buttons call the right actions), the `/api/verify-email` route's redirect targets, and `requireRole`'s end-to-end behavior for each role, following the existing `page.test.tsx` / `route.test.ts` pattern already used throughout `src/app`.
