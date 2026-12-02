import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Static checks for the manual wipe script. Nothing here runs the script or
 * opens any `.env` file; it only reads source and config text.
 *
 * Validates: Requirements 9.8, 9.12, 10.7
 */

const root = resolve(__dirname, "..");
const read = (relativePath: string): string =>
  readFileSync(join(root, relativePath), "utf8");

const workflowFiles = (): string[] => {
  const dir = join(root, ".github", "workflows");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /\.ya?ml$/i.test(name))
    .map((name) => join(".github", "workflows", name));
};

const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("wipe-user-data is never wired into automation (9.8)", () => {
  it("is not referenced by any package.json script", () => {
    const pkg = JSON.parse(read("package.json")) as {
      scripts?: Record<string, string>;
    };
    for (const [name, command] of Object.entries(pkg.scripts ?? {}))
      expect(`${name}: ${command}`).not.toContain("wipe-user-data");
  });

  it("is not referenced by any GitHub workflow", () => {
    const files = workflowFiles();
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(read(file)).not.toContain("wipe-user-data");
  });

  it("is not referenced by the Dockerfile or docker-compose.yml", () => {
    for (const file of ["Dockerfile", "docker-compose.yml"])
      if (existsSync(join(root, file)))
        expect(read(file)).not.toContain("wipe-user-data");
  });
});

describe("wipe-user-data never reads .env files (9.12, 10.7)", () => {
  const code = stripComments(read("scripts/wipe-user-data.ts"));

  it("does not import dotenv or similar loaders", () => {
    expect(code).not.toMatch(/\bdotenv\b/i);
    expect(code).not.toMatch(/\bloadEnvFile\b/);
    expect(code).not.toMatch(/@next\/env/);
  });

  it("does not read files from disk", () => {
    expect(code).not.toMatch(/\b(readFile|readFileSync|createReadStream|openSync)\b/);
    expect(code).not.toMatch(/from\s+["'](node:)?fs(\/promises)?["']/);
  });

  it("does not mention .env paths in code", () => {
    // `process.env` is fine; a string literal naming a `.env` file is not.
    expect(code).not.toMatch(/["'`/\\]\.env(\.[\w.-]+)?["'`]?/);
  });
});
