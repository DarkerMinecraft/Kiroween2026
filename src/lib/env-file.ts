import { randomBytes } from "node:crypto";
import { access, rename, readFile, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LINE_BREAK = /\r\n|\n/;

export interface EnvWriteResult {
  readonly path: string;
  readonly status: "written" | "skipped_missing";
}

const assertValidUpdates = (updates: Readonly<Record<string, string>>): void => {
  for (const [key, value] of Object.entries(updates)) {
    if (!KEY_PATTERN.test(key)) throw new Error(`Invalid env key: ${key}`);
    if (/[\r\n]/.test(value)) throw new Error(`Env value for ${key} must be a single line`);
  }
};

const lineKey = (line: string): string | null => {
  const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
  return match ? match[1] : null;
};

/**
 * Pure text transform. Replaces the value of each existing `KEY=` line in
 * place, keeps every other line (comments, blanks, order, line endings), and
 * appends keys that are not present on new lines.
 */
export const applyEnvUpdates = (
  content: string,
  updates: Readonly<Record<string, string>>,
): string => {
  assertValidUpdates(updates);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content === "" ? [] : content.split(LINE_BREAK);
  const hadTrailingNewline = lines.length > 0 && lines[lines.length - 1] === "";
  if (hadTrailingNewline) lines.pop();

  const seen = new Set<string>();
  const next = lines.map((line) => {
    const key = lineKey(line);
    if (key === null || !Object.hasOwn(updates, key)) return line;
    seen.add(key);
    const prefix = line.startsWith("export ") ? "export " : "";
    return `${prefix}${key}=${updates[key]}`;
  });

  for (const [key, value] of Object.entries(updates)) {
    if (!seen.has(key)) next.push(`${key}=${value}`);
  }

  if (next.length === 0) return "";
  // Files normally end with a newline; keep that when present or when appending to empty.
  return next.join(eol) + (hadTrailingNewline || lines.length === 0 ? eol : "");
};

/**
 * Minimal parser (last assignment wins), mainly for tests. Ignores comments
 * and blank lines; does not strip quotes.
 */
export const parseEnvContent = (content: string): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const line of content.split(LINE_BREAK)) {
    const key = lineKey(line);
    if (key === null) continue;
    result[key] = line.slice(line.indexOf("=") + 1);
  }
  return result;
};

const fileExists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

/**
 * Applies updates to an existing env file via temp file + rename in the same
 * directory. A missing file is skipped (reported, not created). File contents
 * are never logged.
 */
export const writeEnvFileAtomic = async (
  path: string,
  updates: Readonly<Record<string, string>>,
): Promise<EnvWriteResult> => {
  if (!(await fileExists(path))) return { path, status: "skipped_missing" };

  const original = await readFile(path, "utf8");
  const updated = applyEnvUpdates(original, updates);
  const tempPath = join(
    dirname(path),
    `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`,
  );
  try {
    await writeFile(tempPath, updated, { encoding: "utf8", flag: "wx" });
    await rename(tempPath, path);
  } catch (error) {
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }
  return { path, status: "written" };
};
