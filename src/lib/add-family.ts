/**
 * Pure dial-target resolution for the `add_family` tool.
 *
 * The only numbers that can ever be returned come from the stored
 * Family_Contacts passed in; the name from the AI is used for lookup only and
 * is never treated as a number (Req 10.8). No IO.
 *
 * Requirements: 10.1, 10.5, 10.6, 10.8, 10.9.
 */

/** Minimal shape of a stored Family_Contact the resolver needs. */
export interface FamilyContactCandidate {
  readonly e164Number: string;
  readonly displayName: string | null;
}

export const FAMILY_DIAL_OUTCOMES = {
  dial: "dial",
  notFound: "not_found",
  ambiguous: "ambiguous",
  alreadyInConference: "already_in_conference",
} as const;

export type FamilyDialOutcome =
  (typeof FAMILY_DIAL_OUTCOMES)[keyof typeof FAMILY_DIAL_OUTCOMES];

export interface FamilyDialTarget<
  TContact extends FamilyContactCandidate = FamilyContactCandidate,
> {
  readonly outcome: typeof FAMILY_DIAL_OUTCOMES.dial;
  readonly contact: TContact;
  /** Always `contact.e164Number`, taken from the stored contact. */
  readonly e164Number: string;
}

export interface FamilyNoDial {
  readonly outcome: Exclude<FamilyDialOutcome, typeof FAMILY_DIAL_OUTCOMES.dial>;
}

export type FamilyDialResolution<
  TContact extends FamilyContactCandidate = FamilyContactCandidate,
> = FamilyDialTarget<TContact> | FamilyNoDial;

const normalizeName = (name: string): string => name.trim().toLowerCase();

/**
 * Resolve which Family_Contact, if any, to dial for a spoken `name`.
 *
 * - Matches stored display names ignoring letter case (Req 10.1).
 * - No match: no dial (Req 10.5). Several matches: no dial (Req 10.6).
 * - A single match already in the Conference: no dial (Req 10.9).
 * - `conferenceMemberNumbers` are E.164 numbers already on the Conference.
 */
export const resolveFamilyDialTargets = <
  TContact extends FamilyContactCandidate = FamilyContactCandidate,
>(
  familyContacts: readonly TContact[],
  name: string,
  conferenceMemberNumbers: readonly string[],
): FamilyDialResolution<TContact> => {
  const wanted = typeof name === "string" ? normalizeName(name) : "";
  if (wanted.length === 0) return { outcome: FAMILY_DIAL_OUTCOMES.notFound };

  const matches = familyContacts.filter(
    (contact) =>
      contact.displayName !== null && normalizeName(contact.displayName) === wanted,
  );

  if (matches.length === 0) return { outcome: FAMILY_DIAL_OUTCOMES.notFound };
  if (matches.length > 1) return { outcome: FAMILY_DIAL_OUTCOMES.ambiguous };

  const [contact] = matches;
  if (conferenceMemberNumbers.includes(contact.e164Number)) {
    return { outcome: FAMILY_DIAL_OUTCOMES.alreadyInConference };
  }

  return {
    outcome: FAMILY_DIAL_OUTCOMES.dial,
    contact,
    e164Number: contact.e164Number,
  };
};
