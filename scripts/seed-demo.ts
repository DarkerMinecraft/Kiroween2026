import "dotenv/config";
import { prisma } from "@/lib/prisma";
import { setSeniorTrial } from "@/lib/demo-trial";
import { isTrialForwardingEnabled } from "@/lib/screening";
import { PROVISIONING_STATES } from "@/lib/constants";
import { configureInboundHandler, findNumberIdByE164 } from "@/lib/signalwire";
import { inboundHandlerUrl } from "@/lib/telephony-urls";

/**
 * Demo seed (task 5.5). Usage: `npm run seed:demo`.
 *
 * Creates or updates the demo Senior and everything a live call needs, then
 * points the Protection_Number at the public inbound URL. Every write is an
 * upsert on a unique key, so re-running creates no duplicates and re-points the
 * number after the ngrok URL changes. Logs only masked numbers.
 */

const DEMO_SENIOR_EMAIL = "demo-senior@mabel.local";
const DEMO_SENIOR_USER_ID = "demo-senior-user";
const E164 = /^\+[1-9][0-9]{6,14}$/;

const REQUIRED_PHONES = [
  "SPIKE_OPERATOR_NUMBER",
  "SPIKE_SENIOR_PHONE",
  "SPIKE_SAVED_PHONE",
  "SPIKE_BLOCKED_PHONE",
  "SPIKE_MARIA_PHONE",
] as const;

/** Shows only the last 4 digits of a phone number. */
const mask = (phone: string): string => `***${phone.slice(-4)}`;

const readPhones = (): Record<(typeof REQUIRED_PHONES)[number], string> => {
  const missing = REQUIRED_PHONES.filter((name) => !process.env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
  const invalid = REQUIRED_PHONES.filter((name) => !E164.test((process.env[name] ?? "").trim()));
  if (invalid.length > 0) {
    throw new Error(`Not in E.164 format (+15551234567): ${invalid.join(", ")}`);
  }
  return Object.fromEntries(
    REQUIRED_PHONES.map((name) => [name, (process.env[name] ?? "").trim()]),
  ) as Record<(typeof REQUIRED_PHONES)[number], string>;
};

export const seedDemo = async (): Promise<void> => {
  if (!isTrialForwardingEnabled()) {
    throw new Error('Refusing to seed: TRIAL_FORWARDING must be exactly "true" (demo only).');
  }
  const phones = readPhones();
  const operator = phones.SPIKE_OPERATOR_NUMBER;

  // Read-only SignalWire lookup first, so a wrong number fails before any write.
  const numberId = await findNumberIdByE164(operator);
  if (!numberId) {
    throw new Error(`SignalWire project does not own ${mask(operator)}.`);
  }

  const user = await prisma.user.upsert({
    where: { email: DEMO_SENIOR_EMAIL },
    update: {},
    create: {
      id: DEMO_SENIOR_USER_ID,
      name: "Demo Senior",
      email: DEMO_SENIOR_EMAIL,
      emailVerified: true,
    },
    select: { id: true },
  });

  const senior = await prisma.seniorProfile.upsert({
    where: { userId: user.id },
    update: {},
    create: { userId: user.id },
    select: { id: true },
  });
  const seniorId = senior.id;

  await prisma.consentRecord.upsert({
    where: { seniorId },
    update: { withdrawn: false, protectionNumber: operator },
    create: {
      seniorId,
      protectionNumber: operator,
      consentedAt: new Date(),
      withdrawn: false,
    },
  });

  await prisma.knownContact.upsert({
    where: { seniorId_e164Number: { seniorId, e164Number: phones.SPIKE_SAVED_PHONE } },
    update: {},
    create: {
      seniorId,
      e164Number: phones.SPIKE_SAVED_PHONE,
      displayName: "Saved Contact",
    },
  });

  await prisma.knownContact.upsert({
    where: { seniorId_e164Number: { seniorId, e164Number: phones.SPIKE_MARIA_PHONE } },
    update: { isFamily: true, isPrimary: true },
    create: {
      seniorId,
      e164Number: phones.SPIKE_MARIA_PHONE,
      displayName: "Maria",
      isFamily: true,
      isPrimary: true,
    },
  });

  await prisma.blockedNumber.upsert({
    where: { seniorId_e164Number: { seniorId, e164Number: phones.SPIKE_BLOCKED_PHONE } },
    update: {},
    create: { seniorId, e164Number: phones.SPIKE_BLOCKED_PHONE },
  });

  await prisma.protectionNumber.upsert({
    where: { seniorId },
    update: {
      e164Number: operator,
      personalNumber: phones.SPIKE_SENIOR_PHONE,
      signalwireId: numberId,
      provisioningState: PROVISIONING_STATES.active,
    },
    create: {
      seniorId,
      e164Number: operator,
      personalNumber: phones.SPIKE_SENIOR_PHONE,
      signalwireId: numberId,
      provisioningState: PROVISIONING_STATES.active,
    },
  });

  const caregiverEmail = process.env.DEMO_CAREGIVER_EMAIL?.trim();
  if (caregiverEmail) {
    const caregiver = await prisma.user.findFirst({
      where: { email: { equals: caregiverEmail, mode: "insensitive" } },
      select: { caregiverProfile: { select: { id: true } } },
    });
    const caregiverId = caregiver?.caregiverProfile?.id;
    if (caregiverId) {
      await prisma.careLink.upsert({
        where: { caregiverId_seniorId: { caregiverId, seniorId } },
        update: { active: true },
        create: { caregiverId, seniorId, active: true },
      });
      console.log("Linked the demo Caregiver to the demo Senior.");
    } else {
      console.log("DEMO_CAREGIVER_EMAIL matched no Caregiver account; skipped the Care_Link.");
    }
  }

  const { forwardingActive } = await setSeniorTrial(seniorId);

  await configureInboundHandler(numberId, "Mabel demo Protection Number", inboundHandlerUrl());

  console.log(`Seeded demo Senior (Personal_Number ${mask(phones.SPIKE_SENIOR_PHONE)}).`);
  console.log(`Protection_Number ${mask(operator)} now points at the inbound URL.`);
  console.log(`forwardingActive=${String(forwardingActive)}`);
};

// Run only when executed directly (not when imported by tests).
if (process.argv[1]?.endsWith("seed-demo.ts")) {
  seedDemo()
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : "Seed failed.");
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
