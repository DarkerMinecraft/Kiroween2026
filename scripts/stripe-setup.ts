import "dotenv/config";
import Stripe from "stripe";
import { writeEnvFileAtomic, type EnvWriteResult } from "../src/lib/env-file";

/**
 * Stripe setup (caregiver-dashboard-management task 6.1). Usage:
 * `npm run stripe:setup` (test key) or `npm run stripe:setup -- --live`.
 *
 * Creates, or reuses by lookup key, the Family and Partner products and
 * monthly prices, then writes their ids and amounts to `.env` (test-mode key)
 * or `.env.production` (live-mode key). Prints only names, ids and amounts.
 * Env files are read only by `writeEnvFileAtomic`, which never logs contents.
 */

export const FAMILY_LOOKUP_KEY = "mabel_family_monthly";
export const PARTNER_LOOKUP_KEY = "mabel_partner_monthly";
export const FAMILY_PRODUCT_NAME = "Mabel Family Plan";
export const PARTNER_PRODUCT_NAME = "Mabel Partner Plan";
export const DEFAULT_FAMILY_CENTS = 1499;
export const DEFAULT_PARTNER_CENTS = 1299;
export const MIN_FAMILY_CENTS = 1499;
export const MAX_FAMILY_CENTS = 1999;

export type StripeMode = "test" | "live";

/** The slice of the Stripe client this script uses, so tests can inject a fake. */
export interface StripeSetupClient {
  readonly prices: {
    list: (params: {
      lookup_keys: string[];
      limit: number;
    }) => Promise<{
      data: ReadonlyArray<{
        id: string;
        unit_amount: number | null;
        product: string | { id: string };
      }>;
    }>;
    create: (params: {
      product: string;
      currency: "usd";
      unit_amount: number;
      recurring: { interval: "month"; usage_type: "licensed" };
      lookup_key: string;
    }) => Promise<{ id: string; unit_amount: number | null }>;
  };
  readonly products: {
    create: (params: { name: string }) => Promise<{ id: string }>;
  };
}

export type EnvFileWriter = (
  path: string,
  updates: Readonly<Record<string, string>>,
) => Promise<EnvWriteResult>;

export interface StripeSetupOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly argv: readonly string[];
  readonly createClient: (secretKey: string) => StripeSetupClient;
  readonly writeEnvFile?: EnvFileWriter;
  readonly log?: (line: string) => void;
  readonly logError?: (line: string) => void;
}

export interface StripeSetupResult {
  readonly exitCode: 0 | 1;
  readonly mode?: StripeMode;
  readonly envFile?: string;
  readonly written?: Readonly<Record<string, string>>;
}

const detectMode = (secretKey: string): StripeMode | null => {
  if (/^(sk|rk)_live_/.test(secretKey)) return "live";
  if (/^(sk|rk)_test_/.test(secretKey)) return "test";
  return null;
};

const parseCents = (
  name: string,
  raw: string | undefined,
  fallback: number,
): { ok: true; value: number } | { ok: false; message: string } => {
  if (raw === undefined || raw.trim() === "") return { ok: true, value: fallback };
  const trimmed = raw.trim();
  if (!/^[0-9]+$/.test(trimmed)) {
    return { ok: false, message: `${name} must be a whole number of cents` };
  }
  return { ok: true, value: Number(trimmed) };
};

class StepError extends Error {
  readonly step: string;
  constructor(step: string) {
    super(step);
    this.step = step;
  }
}

const withStep = async <T>(step: string, run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch {
    // The Stripe error is deliberately dropped: only the step name is reported.
    throw new StepError(step);
  }
};

interface PlanSpec {
  readonly label: string;
  readonly productName: string;
  readonly lookupKey: string;
  readonly cents: number;
}

interface PlanOutcome {
  readonly productId: string;
  readonly priceId: string;
  readonly cents: number;
  readonly reused: boolean;
}

const ensurePlan = async (client: StripeSetupClient, plan: PlanSpec): Promise<PlanOutcome> => {
  const existing = await withStep(`look up ${plan.label} price`, () =>
    client.prices.list({ lookup_keys: [plan.lookupKey], limit: 1 }),
  );
  const found = existing.data[0];
  if (found) {
    const productId = typeof found.product === "string" ? found.product : found.product.id;
    return {
      productId,
      priceId: found.id,
      cents: found.unit_amount ?? plan.cents,
      reused: true,
    };
  }
  const product = await withStep(`create ${plan.label} product`, () =>
    client.products.create({ name: plan.productName }),
  );
  const price = await withStep(`create ${plan.label} price`, () =>
    client.prices.create({
      product: product.id,
      currency: "usd",
      unit_amount: plan.cents,
      recurring: { interval: "month", usage_type: "licensed" },
      lookup_key: plan.lookupKey,
    }),
  );
  return {
    productId: product.id,
    priceId: price.id,
    cents: price.unit_amount ?? plan.cents,
    reused: false,
  };
};

export const runStripeSetup = async (options: StripeSetupOptions): Promise<StripeSetupResult> => {
  const log = options.log ?? ((line: string) => console.log(line));
  const logError = options.logError ?? ((line: string) => console.error(line));
  const writeEnvFile = options.writeEnvFile ?? writeEnvFileAtomic;
  const fail = (message: string): StripeSetupResult => {
    logError(message);
    return { exitCode: 1 };
  };

  const secretKey = options.env.STRIPE_SECRET_KEY;
  if (!secretKey) return fail("Missing required environment variable: STRIPE_SECRET_KEY");

  const mode = detectMode(secretKey);
  if (mode === null) {
    return fail("STRIPE_SECRET_KEY must start with sk_test_ or sk_live_");
  }
  if (mode === "live" && !options.argv.includes("--live")) {
    return fail("STRIPE_SECRET_KEY is a live-mode key. Re-run with --live to confirm.");
  }

  const family = parseCents(
    "STRIPE_FAMILY_PRICE_CENTS",
    options.env.STRIPE_FAMILY_PRICE_CENTS,
    DEFAULT_FAMILY_CENTS,
  );
  if (!family.ok) return fail(family.message);
  if (family.value < MIN_FAMILY_CENTS || family.value > MAX_FAMILY_CENTS) {
    return fail(
      `STRIPE_FAMILY_PRICE_CENTS must be between ${MIN_FAMILY_CENTS} and ${MAX_FAMILY_CENTS}`,
    );
  }
  const partner = parseCents(
    "STRIPE_PARTNER_PRICE_CENTS",
    options.env.STRIPE_PARTNER_PRICE_CENTS,
    DEFAULT_PARTNER_CENTS,
  );
  if (!partner.ok) return fail(partner.message);
  if (partner.value <= 0) return fail("STRIPE_PARTNER_PRICE_CENTS must be greater than 0");

  const client = options.createClient(secretKey);
  let familyOutcome: PlanOutcome;
  let partnerOutcome: PlanOutcome;
  try {
    familyOutcome = await ensurePlan(client, {
      label: "Family",
      productName: FAMILY_PRODUCT_NAME,
      lookupKey: FAMILY_LOOKUP_KEY,
      cents: family.value,
    });
    partnerOutcome = await ensurePlan(client, {
      label: "Partner",
      productName: PARTNER_PRODUCT_NAME,
      lookupKey: PARTNER_LOOKUP_KEY,
      cents: partner.value,
    });
  } catch (error) {
    const step = error instanceof StepError ? error.step : "Stripe request";
    return fail(`Stripe step failed: ${step}. No env file was written.`);
  }

  for (const [label, outcome] of [
    ["Family", familyOutcome],
    ["Partner", partnerOutcome],
  ] as const) {
    log(
      `${label}: ${outcome.reused ? "reused" : "created"} product ${outcome.productId}, ` +
        `price ${outcome.priceId}, ${outcome.cents} cents`,
    );
  }

  const updates: Record<string, string> = {
    STRIPE_FAMILY_PRICE_ID: familyOutcome.priceId,
    STRIPE_PARTNER_PRICE_ID: partnerOutcome.priceId,
    STRIPE_FAMILY_PRICE_CENTS: String(familyOutcome.cents),
    STRIPE_PARTNER_PRICE_CENTS: String(partnerOutcome.cents),
  };
  const envFile = mode === "live" ? ".env.production" : ".env";

  let writeResult: EnvWriteResult;
  try {
    writeResult = await writeEnvFile(envFile, updates);
  } catch {
    return fail(`Could not write ${envFile}. The original file is unchanged.`);
  }
  if (writeResult.status === "skipped_missing") {
    log(`Skipped ${envFile}: file does not exist. Set these manually: ${Object.keys(updates).join(", ")}`);
    return { exitCode: 0, mode, envFile, written: {} };
  }
  log(`Wrote ${Object.keys(updates).join(", ")} to ${envFile}`);
  return { exitCode: 0, mode, envFile, written: updates };
};

if (process.argv[1]?.endsWith("stripe-setup.ts")) {
  runStripeSetup({
    env: process.env,
    argv: process.argv.slice(2),
    createClient: (secretKey) => new Stripe(secretKey) as unknown as StripeSetupClient,
  })
    .then((result) => {
      process.exit(result.exitCode);
    })
    .catch(() => {
      console.error("Stripe setup failed unexpectedly.");
      process.exit(1);
    });
}
