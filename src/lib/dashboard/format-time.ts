/**
 * Formats a timestamp like "Dec 1, 5:38 PM" in the given IANA time zone.
 * Falls back to UTC when the zone is missing or invalid.
 */
export const formatLocalTime = (date: Date, timeZone?: string): string => {
  const options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  };
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
  } catch {
    formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
  }
  // Newer ICU versions put a narrow no-break space before AM/PM.
  return formatter.format(date).replace(/[\u202f\u00a0]/g, " ").trim();
};

/** Stable server-side text, identical on every render: e.g. "Dec 1, 10:38 PM UTC". */
export const formatUtcFallback = (date: Date): string =>
  `${formatLocalTime(date, "UTC")} UTC`;
