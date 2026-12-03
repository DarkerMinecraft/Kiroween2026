import { ROLES, type Role, type SubscriptionState } from "@/lib/constants";
import { LEGAL_LAST_UPDATED } from "@/lib/legal";
import { prisma } from "@/lib/prisma";

/** Label used when a linked Senior has no display name set. */
const LINKED_SENIOR_FALLBACK_LABEL = "Linked senior";

export interface DataExport {
  readonly generatedAt: string; // ISO UTC
  readonly legalVersion: string;
  readonly profile: {
    readonly name: string;
    readonly emailOrUsername: string;
    readonly role: Role;
    readonly createdAt: string;
    readonly emailVerified: boolean;
    readonly phoneVerified: boolean;
  };
  readonly acceptanceRecords: ReadonlyArray<{
    readonly legalVersion: string;
    readonly acceptedAt: string;
    readonly documentSet: string;
  }>;
  readonly contactNumbers: ReadonlyArray<{
    readonly e164Number: string;
    readonly label: string | null;
    readonly isPrimary: boolean;
  }>;
  readonly preferences?: Record<string, unknown>;
  readonly subscriptions: ReadonlyArray<{
    readonly plan: "family" | "partner";
    readonly state: SubscriptionState;
    readonly stripeSubscriptionId: string;
    readonly stripeCustomerId: string | null;
  }>;
  readonly senior?: {
    readonly consent: { readonly withdrawn: boolean; readonly consentedAt: string } | null;
    readonly knownContacts: ReadonlyArray<{
      readonly e164Number: string;
      readonly displayName: string | null;
    }>;
    readonly blockedNumbers: ReadonlyArray<{ readonly e164Number: string }>;
    readonly callRecords: ReadonlyArray<{
      readonly startedAt: string;
      readonly callerNumber: string;
      readonly disposition: string;
      readonly report: {
        readonly statedPurpose: string;
        readonly riskCategory: string;
        readonly reasonText: string;
      } | null;
      readonly flaggedEvents: ReadonlyArray<{
        readonly redFlagSentence: string;
        readonly riskScore: number | null;
      }>;
    }>;
  };
  readonly caregiver?: { readonly linkedSeniorNames: readonly string[] };
}

interface SubscriptionRow {
  readonly id: string;
  readonly stripeSubscriptionId: string;
  readonly state: string;
  readonly seniorId: string | null;
  readonly partnerId: string | null;
}

const toSubscriptionEntry = (
  row: SubscriptionRow,
  stripeCustomerId: string | null,
): DataExport["subscriptions"][number] => ({
  plan: row.partnerId ? "partner" : "family",
  state: row.state as SubscriptionState,
  stripeSubscriptionId: row.stripeSubscriptionId,
  stripeCustomerId,
});

/**
 * Assemble the Data_Export for one signed-in User. Every query is scoped to
 * `userId` (and, for a Senior, to that Senior's own SeniorProfile id). The
 * Account/Session/Verification/PhoneVerification tables are never read, so no
 * password hash, session token, verification code or provider credential can
 * reach the result. A Caregiver's linked Seniors appear by name only.
 */
export const buildDataExport = async (userId: string, role: Role): Promise<DataExport> => {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      name: true,
      email: true,
      username: true,
      createdAt: true,
      emailVerified: true,
      phoneVerified: true,
    },
  });

  const acceptances = await prisma.acceptanceRecord.findMany({
    where: { userId },
    orderBy: { acceptedAt: "asc" },
    select: { legalVersion: true, acceptedAt: true, documentSet: true },
  });

  const base = {
    generatedAt: new Date().toISOString(),
    legalVersion: LEGAL_LAST_UPDATED,
    profile: {
      name: user.name,
      emailOrUsername: user.username ?? user.email,
      role,
      createdAt: user.createdAt.toISOString(),
      emailVerified: user.emailVerified,
      phoneVerified: user.phoneVerified,
    },
    acceptanceRecords: acceptances.map((a) => ({
      legalVersion: a.legalVersion,
      acceptedAt: a.acceptedAt.toISOString(),
      documentSet: a.documentSet,
    })),
  };

  if (role === ROLES.senior) {
    const senior = await prisma.seniorProfile.findUnique({
      where: { userId },
      select: {
        id: true,
        personalNumber: true,
        preferences: {
          select: {
            textSize: true,
            contrastMode: true,
            displayName: true,
            showKnownContacts: true,
            showRecentCalls: true,
          },
        },
        consent: { select: { withdrawn: true, consentedAt: true } },
        knownContacts: { select: { e164Number: true, displayName: true } },
        blockedNumbers: { select: { e164Number: true } },
      },
    });
    if (!senior) throw new Error("Senior profile not found");

    const calls = await prisma.callRecord.findMany({
      where: { seniorId: senior.id },
      orderBy: { startedAt: "asc" },
      select: {
        startedAt: true,
        callerNumber: true,
        disposition: true,
        report: { select: { statedPurpose: true, riskCategory: true, reasonText: true } },
        callSession: {
          select: { flaggedEvents: { select: { redFlagSentence: true, riskScore: true } } },
        },
      },
    });

    return {
      ...base,
      contactNumbers: senior.personalNumber
        ? [{ e164Number: senior.personalNumber, label: "Personal number", isPrimary: true }]
        : [],
      ...(senior.preferences ? { preferences: { ...senior.preferences } } : {}),
      subscriptions: [],
      senior: {
        consent: senior.consent
          ? {
              withdrawn: senior.consent.withdrawn,
              consentedAt: senior.consent.consentedAt.toISOString(),
            }
          : null,
        knownContacts: senior.knownContacts,
        blockedNumbers: senior.blockedNumbers,
        callRecords: calls.map((c) => ({
          startedAt: c.startedAt.toISOString(),
          callerNumber: c.callerNumber,
          disposition: c.disposition,
          report: c.report,
          flaggedEvents: c.callSession?.flaggedEvents ?? [],
        })),
      },
    };
  }

  // Caregiver or Partner: contacts, subscriptions and linked Senior names only.
  const subscriptions = new Map<string, DataExport["subscriptions"][number]>();
  const addSubscriptions = (rows: readonly SubscriptionRow[], customerId: string | null) => {
    for (const row of rows)
      if (!subscriptions.has(row.id)) subscriptions.set(row.id, toSubscriptionEntry(row, customerId));
  };
  const subscriptionSelect = {
    id: true,
    stripeSubscriptionId: true,
    state: true,
    seniorId: true,
    partnerId: true,
  } as const;

  if (role === ROLES.caregiver) {
    const caregiver = await prisma.caregiverProfile.findUnique({
      where: { userId },
      select: {
        contactNumbers: { select: { e164Number: true, label: true, isPrimary: true } },
        billing: {
          select: {
            stripeCustomerId: true,
            subscriptions: { select: subscriptionSelect },
          },
        },
        careLinks: {
          where: { active: true },
          select: { senior: { select: { preferences: { select: { displayName: true } } } } },
        },
      },
    });
    if (!caregiver) throw new Error("Caregiver profile not found");
    if (caregiver.billing)
      addSubscriptions(caregiver.billing.subscriptions, caregiver.billing.stripeCustomerId);

    return {
      ...base,
      contactNumbers: caregiver.contactNumbers,
      subscriptions: [...subscriptions.values()],
      caregiver: {
        linkedSeniorNames: caregiver.careLinks.map(
          (l) => l.senior.preferences?.displayName ?? LINKED_SENIOR_FALLBACK_LABEL,
        ),
      },
    };
  }

  const partner = await prisma.partnerProfile.findUnique({
    where: { userId },
    select: {
      subscription: { select: subscriptionSelect },
      billing: {
        select: { stripeCustomerId: true, subscriptions: { select: subscriptionSelect } },
      },
      memberships: {
        where: { active: true },
        select: { senior: { select: { preferences: { select: { displayName: true } } } } },
      },
    },
  });
  if (!partner) throw new Error("Partner profile not found");
  const customerId = partner.billing?.stripeCustomerId ?? null;
  if (partner.subscription) addSubscriptions([partner.subscription], customerId);
  if (partner.billing) addSubscriptions(partner.billing.subscriptions, customerId);

  return {
    ...base,
    contactNumbers: [],
    subscriptions: [...subscriptions.values()],
    caregiver: {
      linkedSeniorNames: partner.memberships.map(
        (m) => m.senior.preferences?.displayName ?? LINKED_SENIOR_FALLBACK_LABEL,
      ),
    },
  };
};
