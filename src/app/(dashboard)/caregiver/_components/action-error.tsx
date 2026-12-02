import type { DashboardActionResult } from "@/app/(dashboard)/caregiver/actions";

/** Inline typed error text for a failed action; renders nothing without a failure. */
export const ActionError = ({
  failure,
  field,
  exclude,
}: {
  failure: DashboardActionResult | null;
  /** When set, only shows failures for this field; otherwise only field-less ones. */
  field?: string;
  /** For the general message: field names that other controls already display. */
  exclude?: readonly string[];
}) => {
  if (!failure || failure.ok) return null;
  const matches = field
    ? failure.field === field
    : !failure.field || !(exclude ?? []).includes(failure.field);
  if (!matches) return null;
  return (
    <p role="alert" className="text-xs text-destructive">
      {failure.message ?? "Something went wrong. Please try again."}
    </p>
  );
};
