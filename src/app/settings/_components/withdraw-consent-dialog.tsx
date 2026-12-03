"use client";

import { withdrawMyConsent } from "@/app/actions/settings-consent";
import { ConfirmActionButton } from "@/app/(dashboard)/caregiver/_components/confirm-action-button";

/** Asks for confirmation, then withdraws the Senior's call-screening consent. */
export const WithdrawConsentDialog = () => (
  <ConfirmActionButton
    label="Withdraw consent"
    title="Withdraw your consent?"
    description="Mabel will stop screening your calls and call forwarding will be turned off. You can give consent again later."
    confirmLabel="Withdraw consent"
    action={() => withdrawMyConsent()}
  />
);
