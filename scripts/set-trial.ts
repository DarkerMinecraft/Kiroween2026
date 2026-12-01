import "dotenv/config";
import { prisma } from "@/lib/prisma";
import { setSeniorTrial } from "@/lib/demo-trial";

/** Usage: npm run set-trial -- <seniorEmail>  (demo only; needs TRIAL_FORWARDING=true). */
const main = async (): Promise<void> => {
  const email = process.argv[2];
  if (!email) throw new Error("Usage: npm run set-trial -- <seniorEmail>");

  const user = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { seniorProfile: { select: { id: true } } },
  });
  const seniorId = user?.seniorProfile?.id;
  if (!seniorId) throw new Error("No Senior account found for that email.");

  const { forwardingActive } = await setSeniorTrial(seniorId);
  console.log(`Senior set to trial. forwardingActive=${String(forwardingActive)}`);
};

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
