import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyEnvUpdates } from "./env-file";

// Feature: caregiver-dashboard-management, Property 19: Env_File updates are idempotent
// **Validates: Requirements 12.8, 13.4**

const POOL_KEYS = ["FAKE_KEY", "FAKE_TOKEN", "FAKE_NUMBER", "_FAKE_3"] as const;

const keyArb = fc.oneof(
  fc.constantFrom(...POOL_KEYS),
  fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,10}$/),
);

// Single-line values (no CR/LF), including empty, spaces, quotes and "=".
const valueArb = fc.oneof(
  fc.constant(""),
  fc.stringMatching(/^[A-Za-z0-9_ "'=#.\-]{0,20}$/),
  fc.constantFrom("fake_value", "+15550000000", "fake token with spaces"),
);

const lineArb = fc.oneof(
  fc.tuple(keyArb, valueArb).map(([k, v]) => `${k}=${v}`),
  fc.tuple(keyArb, valueArb).map(([k, v]) => `export ${k}=${v}`),
  fc.stringMatching(/^# [A-Za-z0-9 ]{0,20}$/),
  fc.constant(""),
  fc.stringMatching(/^[^\r\n]{0,25}$/),
);

const contentArb = fc
  .tuple(
    fc.array(lineArb, { maxLength: 12 }),
    fc.constantFrom("\n", "\r\n"),
    fc.boolean(),
  )
  .map(([lines, eol, trailing]) =>
    lines.length === 0 ? "" : lines.join(eol) + (trailing ? eol : ""),
  );

const updatesArb = fc.dictionary(keyArb, valueArb, { maxKeys: 5 });

describe("Property 19: Env_File updates are idempotent", () => {
  it("applying the same updates twice equals applying them once", () => {
    fc.assert(
      fc.property(contentArb, updatesArb, (content, updates) => {
        const once = applyEnvUpdates(content, updates);
        const twice = applyEnvUpdates(once, updates);
        expect(twice).toBe(once);
      }),
      { numRuns: 200 },
    );
  });

  it("is idempotent for arbitrary single-line-per-entry text, not only well-formed lines", () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 120 }),
        updatesArb,
        (content, updates) => {
          const once = applyEnvUpdates(content, updates);
          expect(applyEnvUpdates(once, updates)).toBe(once);
        },
      ),
      { numRuns: 200 },
    );
  });
});
