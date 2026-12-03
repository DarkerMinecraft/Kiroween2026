import Link from "next/link";

import { cn } from "@/lib/utils";

/** Outline pill link to /settings, placed beside the sign-out control. */
export const SettingsLink = ({ className }: { className?: string }) => (
  <Link
    href="/settings"
    className={cn(
      "inline-flex h-auto min-h-11 items-center justify-center rounded-full border border-border bg-background px-5 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy",
      className,
    )}
  >
    Settings
  </Link>
);
