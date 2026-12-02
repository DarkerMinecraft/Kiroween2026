import { describe, it } from "vitest";
import fc from "fast-check";

import { applyEnvUpdates, parseEnvContent } from "@/lib/env-file";

// Feature: caregiver-dashboard-management, Property 18: Env_File updates round-trip.
// For any existing Env_File text (KEY=value lines, comments, blank lines) and
// any set of key/value updates, parsing the result of applyEnvUpdates returns
// every untouched key with its original value and every updated key with its
// new value.
//
// Validates: Requirements 12.7, 13.4

const keyArb = fc
  .stringMatching(/^[A-Z_][A-Z0-9_]{0,11}$/)
  .filter((key) => key.length > 0);

// Single-line fake values: no CR/LF.
const valueArb = fc.string({ maxLength: 30 }).map((v) => v.replace(/[\r\n]/g, ""));

const lineArb = fc.oneof(
  fc.tuple(keyArb, valueArb).map(([k, v]) => `${k}=${v}`),
  fc.tuple(keyArb, valueArb).map(([k, v]) => `export ${k}=${v}`),
  valueArb.map((v) => `# ${v}`),
  fc.constant(""),
);

const contentArb = fc
  .tuple(
    fc.array(lineArb, { maxLength: 15 }),
    fc.constantFrom("\n", "\r\n"),
    fc.boolean(),
  )
  .map(([lines, eol, trailing]) =>
    lines.length === 0 ? "" : lines.join(eol) + (trailing ? eol : ""),
  );

const updatesArb = fc.dictionary(keyArb, valueArb, { maxKeys: 6 });

describe("Feature: caregiver-dashboard-management, Property 18: Env_File updates round-trip", () => {
  it("parsing the updated text yields updated keys with new values and untouched keys unchanged", () => {
    fc.assert(
      fc.property(contentArb, updatesArb, (content, updates) => {
        const before = parseEnvContent(content);
        const after = parseEnvContent(applyEnvUpdates(content, updates));

        for (const [key, value] of Object.entries(updates)) {
          if (after[key] !== value) return false;
        }
        for (const [key, value] of Object.entries(before)) {
          if (Object.hasOwn(updates, key)) continue;
          if (after[key] !== value) return false;
        }
        // No keys appear that were neither in the original nor the updates.
        return Object.keys(after).every(
          (key) => Object.hasOwn(before, key) || Object.hasOwn(updates, key),
        );
      }),
      { numRuns: 200 },
    );
  });
});
