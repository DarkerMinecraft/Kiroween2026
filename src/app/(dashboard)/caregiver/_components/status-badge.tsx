import type { SeniorStatus } from "@/lib/constants";

const STATUS_BADGES: Record<SeniorStatus, { label: string; className: string }> = {
  protected: {
    label: "Protected",
    className: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200",
  },
  needs_attention: {
    label: "Needs attention",
    className: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
  },
  setup_incomplete: {
    label: "Setup incomplete",
    className: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  },
};

/** A small text badge for a Senior's computed status. */
export const StatusBadge = ({ status }: { status: SeniorStatus }) => {
  const badge = STATUS_BADGES[status];
  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${badge.className}`}
    >
      {badge.label}
    </span>
  );
};
