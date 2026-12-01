"use client";

import { useSyncExternalStore } from "react";
import { formatLocalTime, formatUtcFallback } from "@/lib/dashboard/format-time";

interface LocalTimeProps {
  /** ISO 8601 timestamp. */
  readonly iso: string;
}

const subscribe = () => () => {};

/**
 * Renders a timestamp in the viewer's local time zone. The server and the
 * hydration pass render a stable UTC text; the browser then swaps in local time.
 */
export const LocalTime = ({ iso }: LocalTimeProps) => {
  const date = new Date(iso);
  const text = useSyncExternalStore(
    subscribe,
    () => formatLocalTime(date, Intl.DateTimeFormat().resolvedOptions().timeZone),
    () => formatUtcFallback(date),
  );
  return <time dateTime={iso}>{text}</time>;
};
