import type { SeniorStatus } from "@/lib/constants";

const STATUS_BADGES: Record<SeniorStatus, { label: string; dotClassName: string }> = {
  protected: { label: "Protected", dotClassName: "bg-ok" },
  needs_attention: { label: "Needs attention", dotClassName: "bg-alert" },
  setup_incomplete: { label: "Setup incomplete", dotClassName: "bg-lamp" },
};

/** A small pill badge for a Senior's computed status. */
export const StatusBadge = ({ status }: { status: SeniorStatus }) => {
  const badge = STATUS_BADGES[status];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-2.5 py-0.5 text-xs font-semibold text-ink">
      <span aria-hidden="true" className={`size-1.5 rounded-full ${badge.dotClassName}`} />
      {badge.label}
    </span>
  );
};
