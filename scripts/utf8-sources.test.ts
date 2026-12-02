import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Bug condition exploration: every source file under src, scripts, prisma and
 * docs must be valid UTF-8. Each offender is reported with the byte offset and
 * value of every invalid byte.
 */

const root = resolve(__dirname, "..");
const roots = ["src", "scripts", "prisma", "docs"];
const skipDirs = new Set(["node_modules", ".next", ".git"]);
// Text sources only; binary assets (e.g. favicon.ico) are not UTF-8 by design.
const textExtensions = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".md", ".mdx", ".css",
  ".sql", ".prisma", ".sh", ".ps1", ".bat", ".yml", ".yaml", ".toml", ".txt", ".svg", ".html",
]);

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return skipDirs.has(entry.name) ? [] : walk(join(dir, entry.name));
    return entry.isFile() && textExtensions.has(extname(entry.name).toLowerCase()) ? [join(dir, entry.name)] : [];
  });

const isValid = (bytes: Uint8Array): boolean => {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
};

/** Finds every invalid byte by decoding byte-by-byte with a manual UTF-8 scan. */
const findInvalidBytes = (bytes: Uint8Array): { offset: number; value: string }[] => {
  const bad: { offset: number; value: string }[] = [];
  const hex = (b: number) => `0x${b.toString(16).toUpperCase().padStart(2, "0")}`;
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    const need = b < 0x80 ? 0 : b >= 0xc2 && b <= 0xdf ? 1 : b >= 0xe0 && b <= 0xef ? 2 : b >= 0xf0 && b <= 0xf4 ? 3 : -1;
    if (need < 0) {
      bad.push({ offset: i, value: hex(b) });
      i += 1;
      continue;
    }
    const seq = bytes.subarray(i, i + need + 1);
    if (seq.length === need + 1 && isValid(seq)) {
      i += need + 1;
      continue;
    }
    bad.push({ offset: i, value: hex(b) });
    i += 1;
  }
  return bad;
};

export const collectInvalidUtf8Files = () =>
  roots
    .flatMap((r) => {
      try {
        return walk(join(root, r));
      } catch {
        return [];
      }
    })
    .flatMap((file) => {
      const bytes = new Uint8Array(readFileSync(file));
      if (isValid(bytes)) return [];
      return [{ file: relative(root, file).replace(/\\/g, "/"), invalidBytes: findInvalidBytes(bytes) }];
    });

describe("source files are valid UTF-8", () => {
  it("has no file failing a fatal UTF-8 decode", () => {
    const offenders = collectInvalidUtf8Files();
    const report = offenders
      .map((o) => `${o.file}: ${o.invalidBytes.map((b) => `${b.value}@${b.offset}`).join(", ")}`)
      .join("\n");
    expect(report, "files failing fatal UTF-8 decode (file: byte@offset)").toBe("");
  });
});
