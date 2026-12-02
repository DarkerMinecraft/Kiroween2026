import { describe, expect, it, vi } from "vitest";
import {
  FAMILY_LOOKUP_KEY,
  FAMILY_PRODUCT_NAME,
  PARTNER_LOOKUP_KEY,
  PARTNER_PRODUCT_NAME,
  runStripeSetup,
  type StripeSetupClient,
} from "./stripe-setup";

const TEST_KEY = "sk_test_fake";
const LIVE_KEY = "sk_live_fake";

interface FakeOptions {
  readonly existing?: Readonly<Record<string, { id: string; unit_amount: number; product: string }>>;
  readonly failOn?: "prices.list" | "products.create" | "prices.create";
}

const makeFake = (options: FakeOptions = {}) => {
  let productCount = 0;
  let priceCount = 0;
  const maybeFail = (name: NonNullable<FakeOptions["failOn"]>) => {
    if (options.failOn === name) throw new Error("fake stripe secret failure detail");
  };
  const list = vi.fn(async (params: { lookup_keys: string[]; limit: number }) => {
    maybeFail("prices.list");
    const hit = options.existing?.[params.lookup_keys[0]];
    return { data: hit ? [hit] : [] };
  });
  const productCreate = vi.fn(async (params: { name: string }) => {
    void params;
    maybeFail("products.create");
    productCount += 1;
    return { id: `prod_fake${productCount}` };
  });
  const priceCreate = vi.fn(
    async (params: { product: string; unit_amount: number; lookup_key: string }) => {
      maybeFail("prices.create");
      priceCount += 1;
      return { id: `price_fake${priceCount}`, unit_amount: params.unit_amount };
    },
  );
  const client = {
    prices: { list, create: priceCreate },
    products: { create: productCreate },
  } as unknown as StripeSetupClient;
  return { client, list, productCreate, priceCreate };
};

const run = async (
  env: Record<string, string | undefined>,
  argv: string[] = [],
  fake = makeFake(),
) => {
  const writeEnvFile = vi.fn(async (path: string) => ({ path, status: "written" as const }));
  const log = vi.fn();
  const logError = vi.fn();
  const createClient = vi.fn(() => fake.client);
  const result = await runStripeSetup({ env, argv, createClient, writeEnvFile, log, logError });
  return { result, writeEnvFile, log, logError, createClient, fake };
};

describe("runStripeSetup", () => {
  it("creates both products and monthly prices and writes the ids and amounts", async () => {
    const { result, writeEnvFile, fake } = await run({ STRIPE_SECRET_KEY: TEST_KEY });

    expect(fake.productCreate).toHaveBeenCalledTimes(2);
    expect(fake.productCreate).toHaveBeenCalledWith({ name: FAMILY_PRODUCT_NAME });
    expect(fake.productCreate).toHaveBeenCalledWith({ name: PARTNER_PRODUCT_NAME });
    expect(fake.priceCreate).toHaveBeenCalledTimes(2);
    expect(fake.priceCreate).toHaveBeenCalledWith({
      product: "prod_fake1",
      currency: "usd",
      unit_amount: 1499,
      recurring: { interval: "month", usage_type: "licensed" },
      lookup_key: FAMILY_LOOKUP_KEY,
    });
    expect(fake.priceCreate).toHaveBeenCalledWith({
      product: "prod_fake2",
      currency: "usd",
      unit_amount: 1299,
      recurring: { interval: "month", usage_type: "licensed" },
      lookup_key: PARTNER_LOOKUP_KEY,
    });
    expect(result.exitCode).toBe(0);
    expect(writeEnvFile).toHaveBeenCalledTimes(1);
    expect(writeEnvFile).toHaveBeenCalledWith(".env", {
      STRIPE_FAMILY_PRICE_ID: "price_fake1",
      STRIPE_PARTNER_PRICE_ID: "price_fake2",
      STRIPE_FAMILY_PRICE_CENTS: "1499",
      STRIPE_PARTNER_PRICE_CENTS: "1299",
    });
  });

  it("honours an in-range Family amount", async () => {
    const { result, fake } = await run({
      STRIPE_SECRET_KEY: TEST_KEY,
      STRIPE_FAMILY_PRICE_CENTS: "1999",
    });
    expect(result.exitCode).toBe(0);
    expect(fake.priceCreate).toHaveBeenCalledWith(
      expect.objectContaining({ lookup_key: FAMILY_LOOKUP_KEY, unit_amount: 1999 }),
    );
  });

  it("reuses existing prices found by lookup key without creating anything", async () => {
    const fake = makeFake({
      existing: {
        [FAMILY_LOOKUP_KEY]: { id: "price_existing_f", unit_amount: 1799, product: "prod_existing_f" },
        [PARTNER_LOOKUP_KEY]: { id: "price_existing_p", unit_amount: 1100, product: "prod_existing_p" },
      },
    });
    const { result, writeEnvFile } = await run({ STRIPE_SECRET_KEY: TEST_KEY }, [], fake);

    expect(fake.productCreate).not.toHaveBeenCalled();
    expect(fake.priceCreate).not.toHaveBeenCalled();
    expect(result.exitCode).toBe(0);
    expect(writeEnvFile).toHaveBeenCalledWith(".env", {
      STRIPE_FAMILY_PRICE_ID: "price_existing_f",
      STRIPE_PARTNER_PRICE_ID: "price_existing_p",
      STRIPE_FAMILY_PRICE_CENTS: "1799",
      STRIPE_PARTNER_PRICE_CENTS: "1100",
    });
  });

  it("creates only the missing plan when one already exists", async () => {
    const fake = makeFake({
      existing: {
        [FAMILY_LOOKUP_KEY]: { id: "price_existing_f", unit_amount: 1499, product: "prod_existing_f" },
      },
    });
    const { result } = await run({ STRIPE_SECRET_KEY: TEST_KEY }, [], fake);
    expect(result.exitCode).toBe(0);
    expect(fake.productCreate).toHaveBeenCalledTimes(1);
    expect(fake.productCreate).toHaveBeenCalledWith({ name: PARTNER_PRODUCT_NAME });
  });

  it.each(["1498", "2000", "abc", "14.99"])(
    "rejects out-of-range or invalid Family amount %s before any Stripe call",
    async (cents) => {
      const { result, writeEnvFile, createClient, fake, logError } = await run({
        STRIPE_SECRET_KEY: TEST_KEY,
        STRIPE_FAMILY_PRICE_CENTS: cents,
      });
      expect(result.exitCode).toBe(1);
      expect(createClient).not.toHaveBeenCalled();
      expect(fake.list).not.toHaveBeenCalled();
      expect(fake.productCreate).not.toHaveBeenCalled();
      expect(fake.priceCreate).not.toHaveBeenCalled();
      expect(writeEnvFile).not.toHaveBeenCalled();
      expect(logError).toHaveBeenCalled();
    },
  );

  it("fails when STRIPE_SECRET_KEY is missing", async () => {
    const { result, writeEnvFile, createClient, logError } = await run({});
    expect(result.exitCode).toBe(1);
    expect(createClient).not.toHaveBeenCalled();
    expect(writeEnvFile).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("STRIPE_SECRET_KEY"));
  });

  it("refuses a live key without --live", async () => {
    const { result, writeEnvFile, createClient, logError } = await run({
      STRIPE_SECRET_KEY: LIVE_KEY,
    });
    expect(result.exitCode).toBe(1);
    expect(createClient).not.toHaveBeenCalled();
    expect(writeEnvFile).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("--live"));
  });

  it.each(["prices.list", "products.create", "prices.create"] as const)(
    "writes nothing and exits non-zero when Stripe fails at %s",
    async (failOn) => {
      const { result, writeEnvFile, logError } = await run(
        { STRIPE_SECRET_KEY: TEST_KEY },
        [],
        makeFake({ failOn }),
      );
      expect(result.exitCode).toBe(1);
      expect(writeEnvFile).not.toHaveBeenCalled();
      const logged = logError.mock.calls.map((call) => String(call[0])).join("\n");
      expect(logged).not.toContain("fake stripe secret failure detail");
      expect(logged).not.toContain(TEST_KEY);
    },
  );

  it("writes a test key to .env only", async () => {
    const { result, writeEnvFile } = await run({ STRIPE_SECRET_KEY: TEST_KEY });
    expect(result).toMatchObject({ exitCode: 0, mode: "test", envFile: ".env" });
    expect(writeEnvFile.mock.calls.map((call) => call[0])).toEqual([".env"]);
  });

  it("writes a live key with --live to .env.production only", async () => {
    const { result, writeEnvFile } = await run({ STRIPE_SECRET_KEY: LIVE_KEY }, ["--live"]);
    expect(result).toMatchObject({ exitCode: 0, mode: "live", envFile: ".env.production" });
    expect(writeEnvFile.mock.calls.map((call) => call[0])).toEqual([".env.production"]);
  });

  it("never logs the secret key", async () => {
    const { log, logError } = await run({ STRIPE_SECRET_KEY: TEST_KEY });
    const all = [...log.mock.calls, ...logError.mock.calls].map((c) => String(c[0])).join("\n");
    expect(all).not.toContain(TEST_KEY);
  });
});
