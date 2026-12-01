/** Placeholder written in place of a secret. */
export const REDACTED = "[REDACTED]";

/** Environment variables whose values must never appear in logs. */
const SECRET_ENV_VARS = ["SIGNALWIRE_API_TOKEN"] as const;

/** Replaces every occurrence of a secret env value in `text`. */
export const redactSecrets = (text: string): string => {
  let result = text;
  for (const name of SECRET_ENV_VARS) {
    const value = process.env[name];
    if (value) result = result.split(value).join(REDACTED);
  }
  return result;
};

/** Converts any thrown value or log argument to a redacted string. */
export const redactForLog = (value: unknown): string => {
  if (value instanceof Error) return redactSecrets(`${value.name}: ${value.message}`);
  if (typeof value === "string") return redactSecrets(value);
  try {
    return redactSecrets(JSON.stringify(value) ?? String(value));
  } catch {
    return redactSecrets(String(value));
  }
};

/** `console.error` wrapper that redacts secrets from every argument. */
export const logError = (...args: unknown[]): void => {
  console.error(...args.map(redactForLog));
};
