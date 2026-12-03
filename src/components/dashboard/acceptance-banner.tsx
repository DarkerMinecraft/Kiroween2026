import Link from "next/link";

import { getMyAcceptanceStatus } from "@/app/actions/acceptance";

/**
 * Shown on every dashboard when the signed-in user has no current legal
 * acceptance. Read-only: it never blocks the dashboard, screening or
 * forwarding (Req 4.1, 4.2).
 */
export const AcceptanceBanner = async () => {
  let status = null;
  try {
    status = await getMyAcceptanceStatus();
  } catch {
    return null;
  }
  if (!status || status.isCurrent) return null;

  return (
    <div
      role="alert"
      className="rounded-2xl border border-lamp bg-lamp/15 px-5 py-4 text-sm"
    >
      <p className="font-semibold">Please review our updated Terms and Privacy Policy.</p>
      <p className="mt-1">
        <Link
          href="/settings"
          className="inline-flex min-h-11 items-center font-semibold underline"
        >
          Review and accept in Settings
        </Link>
      </p>
    </div>
  );
};
