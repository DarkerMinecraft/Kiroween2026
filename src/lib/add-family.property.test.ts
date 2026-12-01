import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  FAMILY_DIAL_OUTCOMES,
  resolveFamilyDialTargets,
  type FamilyContactCandidate,
} from "./add-family";

// Feature: live-call-protection, Property 4: add_family only ever dials the
// Senior's own Family_Contacts.
// **Validates: Requirements 10.1, 10.2, 10.5, 10.6, 10.8, 10.9, 20.3**

const nameArb = fc.stringMatching(/^[A-Za-z]{1,8}$/);
const numberArb = fc
  .stringMatching(/^[1-9][0-9]{9}$/)
  .map((digits) => `+1${digits}`);

const contactsArb = fc
  .array(
    fc.record({
      e164Number: numberArb,
      displayName: fc.option(nameArb, { nil: null }),
    }),
    { maxLength: 8 },
  )
  .map((list) => list as FamilyContactCandidate[]);

const scrambleCase = (value: string, flips: readonly boolean[]) =>
  [...value]
    .map((ch, i) => (flips[i % Math.max(flips.length, 1)] ? ch.toUpperCase() : ch.toLowerCase()))
    .join("");

describe("Property 4: add_family only dials stored Family_Contacts", () => {
  it("any dialed number is a stored contact's number; non-unique or missing matches never dial", () => {
    fc.assert(
      fc.property(
        contactsArb,
        fc.oneof(nameArb, numberArb, fc.string()),
        fc.array(numberArb, { maxLength: 4 }),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }),
        (contacts, name, inConference, flips) => {
          const result = resolveFamilyDialTargets(
            contacts,
            scrambleCase(name, flips),
            inConference,
          );
          const wanted = name.trim().toLowerCase();
          const matches = contacts.filter(
            (c) => c.displayName !== null && c.displayName.trim().toLowerCase() === wanted,
          );
          if (result.outcome === FAMILY_DIAL_OUTCOMES.dial) {
            expect(matches).toHaveLength(1);
            expect(contacts.map((c) => c.e164Number)).toContain(result.e164Number);
            expect(result.e164Number).toBe(matches[0].e164Number);
            expect(inConference).not.toContain(result.e164Number);
          } else {
            expect("e164Number" in result).toBe(false);
          }
          if (matches.length === 0) {
            expect(result.outcome).toBe(FAMILY_DIAL_OUTCOMES.notFound);
          }
          if (matches.length > 1) {
            expect(result.outcome).toBe(FAMILY_DIAL_OUTCOMES.ambiguous);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("matches a single contact regardless of letter case", () => {
    fc.assert(
      fc.property(
        nameArb,
        numberArb,
        fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }),
        (name, number, flips) => {
          const result = resolveFamilyDialTargets(
            [{ e164Number: number, displayName: name }],
            scrambleCase(name, flips),
            [],
          );
          expect(result).toMatchObject({ outcome: "dial", e164Number: number });
        },
      ),
      { numRuns: 100 },
    );
  });

  it("never dials a number given in the name argument", () => {
    fc.assert(
      fc.property(contactsArb, numberArb, (contacts, spoken) => {
        const result = resolveFamilyDialTargets(contacts, spoken, []);
        expect(result.outcome).not.toBe(FAMILY_DIAL_OUTCOMES.dial);
      }),
      { numRuns: 100 },
    );
  });

  it("never re-dials a contact already in the Conference", () => {
    fc.assert(
      fc.property(nameArb, numberArb, (name, number) => {
        const result = resolveFamilyDialTargets(
          [{ e164Number: number, displayName: name }],
          name,
          [number],
        );
        expect(result.outcome).toBe(FAMILY_DIAL_OUTCOMES.alreadyInConference);
      }),
      { numRuns: 100 },
    );
  });
});
