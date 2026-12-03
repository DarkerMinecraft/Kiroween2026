"use server";

/**
 * Registration and role-setup server actions.
 *
 * `registerCaregiver` handles the public caregiver registration flow; a
 * successful call creates a Better Auth account plus exactly one
 * `CaregiverProfile` (Req 1.1, 1.3). `createSeniorProfile` handles the
 * Caregiver-initiated creation of a Senior account plus exactly one
 * `SeniorProfile` (Req 1.4, 2.1).
 *
 * Validation (email RFC 5322 / ≤254 chars, password 8–128, case-insensitive
 * duplicate email) runs before any write, so a validation failure produces a
 * typed `{ ok: false, field, message }` with no partial writes (Req 1.2, 1.5).
 * When Better Auth creates the account but profile creation then fails, the
 * orphaned `User` is removed so no account is left without its role row.
 *
 * NOTE: the Caregiver↔Senior Care_Link (and its 1–50 cap) is intentionally NOT
 * created here — that is task 11.2. `createSeniorProfile` returns the new
 * Senior's id so the linking action can attach a Care_Link in a follow-up step.
 */

import { randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import { APIError } from "better-auth/api";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { GENERIC_FAILURE_MESSAGE } from "@/lib/action-messages";
import { syncCaregiverFamilyContact } from "@/lib/caregiver-family-contact";
import { normalizeToE164, type DefaultRegion } from "@/lib/phone";
import {
  createPhoneVerificationForUser,
  issueEmailVerification,
} from "@/lib/verification-service";
import { sendSeniorInvite } from "@/lib/senior-invite";
import { LEGAL_LAST_UPDATED } from "@/lib/legal";
import { ACCEPTANCE_DOCUMENT_SET } from "@/lib/legal-version";
import { logError } from "@/lib/log-redaction";
import { dashboardPathForRole } from "@/lib/role-routing";
import { isPlaceholderEmail } from "@/lib/placeholder-email";
import { SIGNUPS_CLOSED_MESSAGE, signupsOpen } from "@/lib/signups";
import {
  clearRoleHint,
  getActualRole,
  writeRoleHint,
} from "@/lib/session-role";

/** Maximum length of an email address per RFC 5321/5322. */
const MAX_EMAIL_LENGTH = 254;
/** Minimum password length accepted at registration (Req 1.1, 1.2). */
const MIN_PASSWORD_LENGTH = 8;
/** Maximum password length accepted at registration (Req 1.1, 1.2). */
const MAX_PASSWORD_LENGTH = 128;

/**
 * Pragmatic RFC 5322 email matcher: a single `@`, a dot-separated local part of
 * unquoted atoms, and a dotted domain with a 2+ char TLD. Paired with the
 * `MAX_EMAIL_LENGTH` bound it rejects the malformed shapes the registration
 * flow must turn away (Req 1.2) without pulling in a full grammar.
 */
const EMAIL_PATTERN =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

/**
 * The result returned by every registration/role-setup action. A failure names
 * the offending `field` so the UI can surface a field-level message, and
 * guarantees no partial write occurred.
 */
export type ActionResult =
  | { ok: true }
  | { ok: false; field: string; message: string };

/** A success carrying the created profile id, for actions that chain further. */
interface ProfileCreated {
  readonly ok: true;
  readonly profileId: string;
}

/** The result of `createSeniorProfile`: the new SeniorProfile id on success. */
export type SeniorProfileResult =
  | ProfileCreated
  | { ok: false; field: string; message: string };

/** Input to the public caregiver registration flow. */
export interface RegisterCaregiverInput {
  readonly email: string;
  readonly password: string;
  readonly name: string;
  /**
   * The sign-up phone number as typed, required for both roles. It is
   * normalized to E.164, stored as `User.verificationPhoneNumber`, and for
   * Caregivers also becomes the primary Caregiver_Contact_Number.
   */
  readonly phoneNumber: string;
}

/** Roles that may register through the public sign-up form. */
const registrableRoleSchema = z.enum(["caregiver", "partner"]);

/** Input to role-aware public registration. `role` is re-validated server-side. */
export interface RegisterAccountInput extends RegisterCaregiverInput {
  readonly role: string;
}

/** Input to Caregiver-initiated Senior account creation. */
export interface CreateSeniorProfileInput {
  /** The Senior's sign-in email. A verification link is sent to it. */
  readonly email: string;
  /**
   * Not used by the Caregiver flow. A Senior chooses their own password from an
   * emailed link, so a random, never-shared one is stored until then. Only
   * tests and seed scripts pass this.
   */
  readonly password?: string;
  readonly name: string;
  /** Already-normalized E.164 Personal_Number stored on the SeniorProfile. */
  readonly personalNumber?: string;
  /**
   * The Caregiver's user id, recorded as `acceptedOnBehalfByUserId` on the
   * Senior's AcceptanceRecord. Used as-is when no `careLink` is given.
   */
  readonly caregiverUserId?: string;
  /**
   * When set, an active Care_Link to this Caregiver is created in the same
   * transaction as the SeniorProfile, subject to the `maxActiveLinks` cap.
   */
  readonly careLink?: {
    readonly caregiverId: string;
    readonly maxActiveLinks: number;
  };
}

/** Thrown inside the profile transaction when the Care_Link cap is reached. */
const CARE_LINK_CAP_EXCEEDED = "CARE_LINK_CAP_EXCEEDED";

const defaultRegion = (): DefaultRegion =>
  (process.env.DEFAULT_PHONE_REGION as DefaultRegion | undefined) ?? "US";

/**
 * The validated, normalized registration input produced by {@link inputSchema}.
 * `email` is already trimmed + lowercased and `name` is already trimmed, so the
 * downstream duplicate lookup, account creation, and profile write all consume
 * the normalized values.
 */
interface ValidatedInput {
  readonly name: string;
  readonly email: string;
  readonly password: string;
}

/**
 * Name field: trimmed, then required to be non-empty. The transform runs before
 * the `min(1)` check so a whitespace-only name rejects with "Name is required".
 */
const nameSchema = z
  .string()
  .transform((value) => value.trim())
  .pipe(z.string().min(1, { message: "Name is required" }));

/**
 * Email field, reproducing the hand-rolled validator's order exactly: trim +
 * lowercase first, then the non-empty / ≤254 / RFC 5322 shape checks run on the
 * NORMALIZED value. The normalized email is what the schema yields, so the
 * downstream case-insensitive duplicate lookup and account creation use it.
 *
 * `z.string` short-circuits on the first failing check, so the messages surface
 * in the same precedence the inline validator used (required → too long → bad
 * shape).
 */
const emailSchema = z
  .string()
  .transform((value) => value.trim().toLowerCase())
  .pipe(
    z
      .string()
      .min(1, { message: "Email is required" })
      .max(MAX_EMAIL_LENGTH, {
        message: "Email must be at most 254 characters",
      })
      .regex(EMAIL_PATTERN, { message: "Email is not a valid address" }),
  );

/**
 * Password field: the 8–128 length bound, checked against the raw value (never
 * trimmed, so leading/trailing characters count toward the length exactly as
 * before). `min` is listed first so a short password reports the floor message.
 */
const passwordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, {
    message: "Password must be at least 8 characters",
  })
  .max(MAX_PASSWORD_LENGTH, {
    message: "Password must be at most 128 characters",
  });

/**
 * The combined registration input schema. Each field keeps its own message
 * strings; field-first ordering (name → email → password) is applied by
 * {@link validateInput} rather than relying on zod's issue collection order.
 */
const inputSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});

/** The field-first precedence the UI and preservation tests depend on. */
const FIELD_ORDER = ["name", "email", "password"] as const;

/**
 * Validates and normalizes a registration input via {@link inputSchema},
 * reproducing the hand-rolled validators' outcome exactly: on failure it
 * returns the single highest-precedence offending field (name → email →
 * password) with the original message string; on success it returns the
 * normalized (trimmed name, trimmed + lowercased email) values so no account or
 * profile is created from un-normalized input.
 */
const validateInput = (
  input: ValidatedInput,
):
  | { ok: true; value: ValidatedInput }
  | { ok: false; field: string; message: string } => {
  const parsed = inputSchema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };

  const issues = parsed.error.issues;
  // Pick the first offending field in the fixed name → email → password order,
  // so the surfaced field/message never depends on zod's internal issue order.
  for (const field of FIELD_ORDER) {
    const issue = issues.find((candidate) => candidate.path[0] === field);
    if (issue) return { ok: false, field, message: issue.message };
  }

  // Unreachable: an invalid parse always carries at least one field issue.
  const [first] = issues;
  return {
    ok: false,
    field: String(first?.path[0] ?? "name"),
    message: first?.message ?? "Invalid input",
  };
};


/**
 * Checks whether an account already exists for `normalizedEmail`. Emails are
 * stored lowercased and `User.email` is unique, so the lookup is a
 * case-insensitive duplicate check (Req 1.5).
 *
 * The Prisma lookup is wrapped: a DB/adapter failure (cold Neon endpoint,
 * connection exhaustion) is converted to a typed failure instead of escaping
 * `"use server"` as an HTTP 500 (Req 2.1, 2.3). The actual-duplicate case is
 * reported unchanged so the caller surfaces the same "already registered"
 * email error. Success distinguishes "found" from "not found" via `exists`.
 */
const emailAlreadyRegistered = async (
  normalizedEmail: string,
): Promise<
  | { ok: true; exists: boolean }
  | { ok: false; field: string; message: string }
> => {
  try {
    const existing = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });
    return { ok: true, exists: existing !== null };
  } catch {
    return { ok: false, field: "form", message: GENERIC_FAILURE_MESSAGE };
  }
};

/**
 * Creates the Better Auth account for a validated, non-duplicate registration.
 * Returns the new user id, or a typed failure when account creation fails.
 *
 * An `APIError` (e.g. a duplicate Better Auth detects itself) surfaces its own
 * user-facing message. Any other error — a Better Auth internal error, a
 * Prisma/Neon adapter failure during the write — is converted to a generic,
 * user-safe message instead of being re-thrown, so a non-`APIError` can never
 * escape `"use server"` and become an opaque HTTP 500 (Req 2.1, 2.3). No raw
 * exception internals and no password ever reach the returned message (Req 2.4).
 */
const createAccount = async (
  name: string,
  email: string,
  password: string,
): Promise<{ ok: true; userId: string } | { ok: false; message: string }> => {
  try {
    const result = await auth.api.signUpEmail({
      body: { name, email, password },
    });
    return { ok: true, userId: result.user.id };
  } catch (error) {
    // `APIError` carries Better Auth's own user-facing status text (e.g. a
    // duplicate-email message), so it is safe to surface. Everything else — a
    // Better Auth internal error, a Prisma/Neon adapter failure — is collapsed
    // to the generic message so no exception internals escape (Req 2.1, 2.3).
    //
    // Defense in depth for Req 2.4: the raw password is only ever passed to
    // `signUpEmail` and must never reappear on the error surface. On the off
    // chance a surfaced `APIError.message` were to echo the submitted password,
    // fall back to the generic message rather than leaking it.
    if (error instanceof APIError) {
      const surfaced = error.message || "Unable to create the account";
      if (surfaced.includes(password))
        return { ok: false, message: GENERIC_FAILURE_MESSAGE };
      return { ok: false, message: surfaced };
    }
    return { ok: false, message: GENERIC_FAILURE_MESSAGE };
  }
};

/** Detects a database unique-constraint failure and which field it hit. */
const uniqueViolation = (
  error: unknown,
): { field: "email"; message: string } | null => {
  if (typeof error !== "object" || error === null) return null;
  const { code } = error as { code?: unknown };
  if (code !== "P2002") return null;
  return { field: "email", message: "This email is already registered" };
};

/**
 * Creates the Better Auth user and credential account WITHOUT creating a
 * session or emitting a `Set-Cookie`. Used only by `createSeniorProfile`, so a
 * Caregiver adding a Senior keeps their own session. It goes through Better
 * Auth's internal adapter (the same calls `signUpEmail` makes) so the password
 * hash format stays identical, which lets the Senior sign in normally later.
 *
 * Error handling matches {@link createAccount}: failures become a typed
 * `{ ok: false, message }`, never an exception, and never echo the password.
 */
const createAccountWithoutSession = async (
  name: string,
  email: string,
  password: string,
  phoneE164?: string,
): Promise<
  | { ok: true; userId: string }
  | { ok: false; message: string; field?: string }
> => {
  let createdUserId: string | undefined;
  try {
    const ctx = await auth.$context;
    const hash = await ctx.password.hash(password);
    const user = await ctx.internalAdapter.createUser(
      {
        email,
        name,
        emailVerified: false,
        ...(phoneE164 === undefined
          ? {}
          : { verificationPhoneNumber: phoneE164, phoneVerified: false }),
      },
      { method: "email-password" },
    );
    if (!user) return { ok: false, message: GENERIC_FAILURE_MESSAGE };
    createdUserId = user.id;
    await ctx.internalAdapter.linkAccount({
      userId: user.id,
      providerId: "credential",
      accountId: user.id,
      password: hash,
    });
    return { ok: true, userId: user.id };
  } catch (error) {
    // Do not leave a user without its credential account.
    if (createdUserId !== undefined)
      await prisma.user.delete({ where: { id: createdUserId } }).catch(() => {});

    const duplicate = uniqueViolation(error);
    if (duplicate)
      return { ok: false, message: duplicate.message, field: duplicate.field };
    if (error instanceof APIError) {
      const surfaced = error.message || "Unable to create the account";
      if (surfaced.includes(password))
        return { ok: false, message: GENERIC_FAILURE_MESSAGE };
      return { ok: false, message: surfaced };
    }
    return { ok: false, message: GENERIC_FAILURE_MESSAGE };
  }
};

/**
 * Registers a new Caregiver: validates the submitted details, rejects a
 * duplicate email case-insensitively, delegates account creation to Better
 * Auth, then creates exactly one `CaregiverProfile` for the new account.
 *
 * On any validation failure no account is created. If account creation
 * succeeds but the profile write fails, the orphaned account is removed so no
 * account is left without its role row (no partial writes).
 */
export const registerAccount = async (
  input: RegisterAccountInput,
): Promise<ActionResult> => {
  // Public sign-ups can be closed; refuse before any validation or write.
  if (!signupsOpen())
    return { ok: false, field: "form", message: SIGNUPS_CLOSED_MESSAGE };

  // The role is checked on the server before anything else, so a `senior` or
  // unknown role can never create a row (Property 2).
  const parsedRole = registrableRoleSchema.safeParse(input.role);
  if (!parsedRole.success)
    return { ok: false, field: "role", message: "Choose Caregiver or Partner" };
  const role = parsedRole.data;

  const validated = validateInput(input);
  if (!validated.ok)
    return { ok: false, field: validated.field, message: validated.message };
  const { name, email, password } = validated.value;

  // The placeholder domain is reserved for legacy username-only Seniors.
  if (isPlaceholderEmail(email))
    return {
      ok: false,
      field: "email",
      message: "Email is not a valid address",
    };

  // Normalize the phone number before any write so an invalid one creates no
  // account (Req 1.3, 1.4).
  const rawPhone = typeof input.phoneNumber === "string" ? input.phoneNumber : "";
  if (rawPhone.trim() === "")
    return { ok: false, field: "phoneNumber", message: "Phone number is required" };
  const normalized = normalizeToE164(rawPhone, defaultRegion());
  if (!normalized.ok)
    return { ok: false, field: "phoneNumber", message: "Enter a valid phone number" };
  const phoneE164 = normalized.e164;

  const duplicate = await emailAlreadyRegistered(email);
  if (!duplicate.ok)
    return { ok: false, field: duplicate.field, message: duplicate.message };
  if (duplicate.exists)
    return {
      ok: false,
      field: "email",
      message: "This email is already registered",
    };

  // A number already verified by another account is rejected (Req 1.5).
  try {
    const taken = await prisma.user.findFirst({
      where: { verificationPhoneNumber: phoneE164, phoneVerified: true },
      select: { id: true },
    });
    if (taken)
      return {
        ok: false,
        field: "phoneNumber",
        message: "This phone number is already registered",
      };
  } catch {
    return { ok: false, field: "form", message: GENERIC_FAILURE_MESSAGE };
  }

  const account = await createAccount(name, email, password);
  if (!account.ok)
    return { ok: false, field: "email", message: account.message };

  try {
    // The phone number, role profile and (for Caregivers) the primary contact
    // number commit together; a failure rolls back all of them and the orphan
    // account is removed below.
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: account.userId },
        data: { verificationPhoneNumber: phoneE164, phoneVerified: false },
      });
      if (role === "partner") {
        await tx.partnerProfile.create({ data: { userId: account.userId } });
      } else {
        await tx.caregiverProfile.create({
          data: {
            userId: account.userId,
            contactNumbers: {
              create: { e164Number: phoneE164, isPrimary: true },
            },
          },
        });
      }
      await tx.acceptanceRecord.create({
        data: {
          userId: account.userId,
          legalVersion: LEGAL_LAST_UPDATED,
          documentSet: ACCEPTANCE_DOCUMENT_SET,
          acceptedAt: new Date(),
        },
      });
    });
  } catch {
    // Roll back the orphaned account so no User is left without a role row,
    // then report a typed failure instead of re-throwing — a profile-write
    // failure must not escape "use server" as an HTTP 500 (Req 2.3, 3.3). The
    // rollback is retained exactly: no partial writes remain.
    await prisma.user.delete({ where: { id: account.userId } }).catch(() => {});
    return { ok: false, field: "form", message: GENERIC_FAILURE_MESSAGE };
  }

  // Best effort: the account is kept if either send fails; /verify shows the
  // pending state and offers a resend (Req 2.8, 3.12).
  try {
    await issueEmailVerification({ id: account.userId, name, email });
    await createPhoneVerificationForUser(account.userId, phoneE164);
  } catch {
    logError("[registration] sending verification messages failed");
  }

  return { ok: true };
};

/** Public Caregiver registration; a thin wrapper over {@link registerAccount}. */
export const registerCaregiver = async (
  input: RegisterCaregiverInput,
): Promise<ActionResult> => registerAccount({ ...input, role: "caregiver" });

/**
 * Best effort: emails the Senior a link to choose their own password and texts
 * a code to the Personal_Number. The account is kept if a send fails; the
 * Senior can ask for a new link on the sign-in page and a new code on their
 * account page.
 */
const sendSeniorVerifications = async (
  userId: string,
  email: string,
  phoneE164: string | undefined,
): Promise<void> => {
  try {
    await sendSeniorInvite(email);
    if (phoneE164 !== undefined)
      await createPhoneVerificationForUser(userId, phoneE164);
  } catch {
    logError("[senior-setup] sending verification messages failed");
  }
};

/**
 * Creates a Senior account during Caregiver-initiated setup: the same
 * validation and duplicate-email rules as caregiver registration, then exactly
 * one `SeniorProfile` for the new account (Req 1.4).
 *
 * This action deliberately stops at the Senior profile. The active Care_Link
 * between the initiating Caregiver and this Senior — and the 1–50 active-link
 * cap — are handled by the care-link management action (task 11.2), which can
 * use the returned `profileId`. On profile-write failure the orphaned account
 * is removed so no partial writes remain.
 */
export const createSeniorProfile = async (
  input: CreateSeniorProfileInput,
): Promise<SeniorProfileResult> => {
  // A Senior signs in with an email, so it is required and must be real.
  if (isPlaceholderEmail(input.email ?? ""))
    return {
      ok: false,
      field: "email",
      message: "Email is not a valid address",
    };

  const validated = validateInput({
    name: input.name,
    password: input.password ?? randomBytes(32).toString("hex"),
    email: input.email ?? "",
  });
  if (!validated.ok)
    return { ok: false, field: validated.field, message: validated.message };
  const { name, email, password } = validated.value;

  const duplicate = await emailAlreadyRegistered(email);
  if (!duplicate.ok)
    return { ok: false, field: duplicate.field, message: duplicate.message };
  if (duplicate.exists)
    return {
      ok: false,
      field: "email",
      message: "This email is already registered",
    };

  // The Personal_Number doubles as the Senior's verification phone. It is
  // stored in E.164 form; an unusable value fails before any write.
  let phoneE164: string | undefined;
  if (input.personalNumber !== undefined) {
    const normalized = normalizeToE164(input.personalNumber, defaultRegion());
    if (!normalized.ok)
      return {
        ok: false,
        field: "personalNumber",
        message: "Enter a valid phone number",
      };
    phoneE164 = normalized.e164;
  }

  // No session: a Caregiver adding a Senior must keep their own session.
  const account = await createAccountWithoutSession(
    name,
    email,
    password,
    phoneE164,
  );
  if (!account.ok)
    return {
      ok: false,
      field: account.field ?? "email",
      message: account.message,
    };

  const { personalNumber, careLink } = input;
  const profileData =
    personalNumber === undefined
      ? { userId: account.userId }
      : { userId: account.userId, personalNumber };

  try {
    // A Caregiver creating the Senior accepts on the Senior's behalf; the
    // acceptance record commits with the profile (Req 3.2, 3.9).
    const acceptanceFor = (onBehalfBy: string | undefined) => ({
      userId: account.userId,
      legalVersion: LEGAL_LAST_UPDATED,
      documentSet: ACCEPTANCE_DOCUMENT_SET,
      acceptedAt: new Date(),
      ...(onBehalfBy === undefined ? {} : { acceptedOnBehalfByUserId: onBehalfBy }),
    });

    if (!careLink) {
      const profile = await prisma.$transaction(async (tx) => {
        const created = await tx.seniorProfile.create({
          data: profileData,
          select: { id: true },
        });
        await tx.acceptanceRecord.create({
          data: acceptanceFor(input.caregiverUserId),
        });
        return created;
      });
      await sendSeniorVerifications(account.userId, email, phoneE164);
      return { ok: true, profileId: profile.id };
    }

    // Profile, Personal_Number and Care_Link commit together or not at all. The
    // cap is re-counted inside the transaction so a race cannot exceed it.
    const profileId = await prisma.$transaction(async (tx) => {
      const activeCount = await tx.careLink.count({
        where: { caregiverId: careLink.caregiverId, active: true },
      });
      if (activeCount >= careLink.maxActiveLinks)
        throw new Error(CARE_LINK_CAP_EXCEEDED);

      const profile = await tx.seniorProfile.create({
        data: profileData,
        select: { id: true },
      });
      await tx.careLink.create({
        data: {
          caregiverId: careLink.caregiverId,
          seniorId: profile.id,
          active: true,
        },
      });
      await syncCaregiverFamilyContact(tx, {
        caregiverId: careLink.caregiverId,
        seniorId: profile.id,
      });
      // careLink.caregiverId is a CaregiverProfile id; resolve its user.
      const caregiver = await tx.caregiverProfile.findUnique({
        where: { id: careLink.caregiverId },
        select: { userId: true },
      });
      await tx.acceptanceRecord.create({
        data: acceptanceFor(caregiver?.userId ?? input.caregiverUserId),
      });
      return profile.id;
    });
    await sendSeniorVerifications(account.userId, email, phoneE164);
    return { ok: true, profileId };
  } catch (error) {
    if (error instanceof Error && error.message === CARE_LINK_CAP_EXCEEDED) {
      await prisma.user
        .delete({ where: { id: account.userId } })
        .catch(() => {});
      return {
        ok: false,
        field: "caregiverUserId",
        message: "Maximum linked seniors reached",
      };
    }
    // Roll back the orphaned account so no User is left without a role row,
    // then report a typed failure instead of re-throwing — a profile-write
    // failure must not escape "use server" as an HTTP 500 (Req 2.3, 3.3). The
    // rollback is retained exactly: no partial writes remain.
    await prisma.user.delete({ where: { id: account.userId } }).catch(() => {});
    return { ok: false, field: "form", message: GENERIC_FAILURE_MESSAGE };
  }
};

/**
 * Resolves where a freshly authenticated account should land, and sets the
 * optimistic role hint cookie the Edge proxy reads.
 *
 * Called from the login page right after a successful sign-in / sign-up. It
 * reads the live session, resolves the role from the database (the source of
 * truth — role is profile-row presence, not a stored column), writes the
 * `scs_role` hint cookie so the proxy can route `/` and `/login` straight to
 * the right dashboard, and returns that same path for the client to navigate
 * to. When no session or no role profile exists yet, it clears any stale hint
 * and falls back to the default dashboard path.
 *
 * The hint cookie is advisory only: dashboards and server actions re-verify the
 * session and role server-side, so a stale or spoofed hint cannot grant access.
 */
export const resolvePostAuthPath = async (): Promise<string> => {
  const cookieStore = await cookies();
  const state = await getActualRole();

  if (state.status !== "ok") {
    clearRoleHint(cookieStore);
    return "/login";
  }

  writeRoleHint(cookieStore, state.role);
  return dashboardPathForRole(state.role);
};

/** Ends the session and clears the advisory role hint. */
export const signOutAction = async (): Promise<void> => {
  await auth.api.signOut({ headers: await headers() });
  clearRoleHint(await cookies());
};
