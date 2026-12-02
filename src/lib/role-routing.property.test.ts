import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as routing from "@/lib/role-routing";

// Bug condition exploration for role-based auth routing (task 1).
// Encodes EXPECTED behavior; meant to FAIL on unfixed code.
// Feature: role-based-auth-routing-fix. All values are fake.

const LIB = __dirname;

/** Loads a sibling module if it exists, else null (module not written yet). */
const loadSibling = async (name: string): Promise<Record<string, unknown> | null> => {
  const file = path.join(LIB, `${name}.ts`);
  if (!existsSync(file)) return null;
  return (await import(/* @vite-ignore */ pathToFileURL(file).href)) as Record<
    string,
    unknown
  >;
};

describe("role hint parsing (Req 1.4)", () => {
  it("roleFromHint rejects every value that is not a role key", () => {
    const roleFromHint = (routing as Record<string, unknown>).roleFromHint as
      | ((v: string) => string | null)
      | undefined;
    expect(typeof roleFromHint).toBe("function");
    fc.assert(
      fc.property(
        fc.string().filter((v) => !["caregiver", "senior", "partner"].includes(v)),
        (hint) => roleFromHint!(hint) === null,
      ),
    );
  });

  it("roleOfPath maps a dashboard and its sub-paths to the owning role", () => {
    const roleOfPath = (routing as Record<string, unknown>).roleOfPath as
      | ((p: string) => string | null)
      | undefined;
    expect(typeof roleOfPath).toBe("function");
    fc.assert(
      fc.property(
        fc.constantFrom("caregiver", "senior", "partner"),
        fc.stringMatching(/^[a-z0-9]{0,8}$/),
        (role, sub) => {
          const p = sub ? `/${role}/${sub}` : `/${role}`;
          return roleOfPath!(p) === role;
        },
      ),
    );
  });

  it("an unknown hint no longer silently resolves to the caregiver dashboard", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z]{1,10}$/).filter(
          (v) => !["caregiver", "senior", "partner"].includes(v),
        ),
        (hint) => routing.dashboardPathForRole(hint) !== "/caregiver",
      ),
    );
  });
});

describe("username sign-in identifier (Req 1.6)", () => {
  it("classifyIdentifier('margaret_h') yields a username", async () => {
    const mod = await loadSibling("sign-in-identifier");
    expect(mod, "src/lib/sign-in-identifier.ts does not exist").not.toBeNull();
    const classify = mod!.classifyIdentifier as (v: string) => {
      kind: string;
      value: string;
    };
    expect(classify("margaret_h")).toEqual({ kind: "username", value: "margaret_h" });
  });

  it("classification is email iff the identifier contains '@'", async () => {
    const mod = await loadSibling("sign-in-identifier");
    expect(mod, "src/lib/sign-in-identifier.ts does not exist").not.toBeNull();
    const classify = mod!.classifyIdentifier as (v: string) => { kind: string };
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (value) => {
        const trimmed = value.trim();
        fc.pre(trimmed.length > 0);
        return (classify(value).kind === "email") === trimmed.includes("@");
      }),
    );
  });
});
