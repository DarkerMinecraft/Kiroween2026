import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Validates: Requirements 8.1 */
const content = readFileSync(resolve(__dirname, "..", ".env.example"), "utf8");
const lines = content.split(/\r?\n/);

const valueOf = (name: string): string | undefined => {
  const line = lines.find((l) => l.startsWith(`${name}=`));
  return line === undefined ? undefined : line.slice(name.length + 1).trim();
};

describe(".env.example registration verification variables", () => {
  it.each([
    "RESEND_API_KEY",
    "RESEND_FROM_EMAIL",
    "PRELUDE_API_KEY",
    "PRELUDE_WEBHOOK_SECRET",
  ])("lists %s with an empty value", (name) => {
    expect(valueOf(name)).toBe("");
  });

  it("lists no SURGE_* variable", () => {
    expect(content).not.toMatch(/SURGE_/);
  });

  it("defines no SMS feature flag", () => {
    const names = lines
      .map((l) => l.match(/^\s*#?\s*([A-Z][A-Z0-9_]*)=/)?.[1])
      .filter((n): n is string => Boolean(n));
    const flags = names.filter((n) => /SMS/.test(n) && /(ENABLE|FLAG|FEATURE)/.test(n));
    expect(flags).toEqual([]);
  });
});
