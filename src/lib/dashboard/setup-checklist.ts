import { PROVISIONING_STATES, type ProvisioningState } from "@/lib/constants";
import { isForwardingActive, type SubscriptionStateInput } from "@/lib/screening";

/** Identifiers of the Setup_Checklist steps, in display order. */
export const CHECKLIST_STEP_KEYS = {
  personalNumber: "personal_number",
  protectionNumber: "protection_number",
  consent: "consent",
  subscription: "subscription",
  contactNumber: "contact_number",
} as const;

export type ChecklistStepKey = (typeof CHECKLIST_STEP_KEYS)[keyof typeof CHECKLIST_STEP_KEYS];
export type ChecklistStepStatus = "done" | "to_do";

export interface ChecklistStep {
  readonly key: ChecklistStepKey;
  readonly status: ChecklistStepStatus;
}

export interface SetupChecklistInput {
  /** Stored Personal_Number, or null/empty when none. */
  readonly personalNumber: string | null;
  readonly provisioningState: ProvisioningState;
  readonly hasValidConsent: boolean;
  readonly subscriptionState: SubscriptionStateInput;
  /** Number of Caregiver_Contact_Numbers the Caregiver has saved. */
  readonly contactNumberCount: number;
}

const toStatus = (isDone: boolean): ChecklistStepStatus => (isDone ? "done" : "to_do");

/** Each step depends only on its own condition. */
export const deriveSetupChecklist = (input: SetupChecklistInput): ChecklistStep[] => [
  {
    key: CHECKLIST_STEP_KEYS.personalNumber,
    status: toStatus(Boolean(input.personalNumber)),
  },
  {
    key: CHECKLIST_STEP_KEYS.protectionNumber,
    status: toStatus(input.provisioningState === PROVISIONING_STATES.active),
  },
  { key: CHECKLIST_STEP_KEYS.consent, status: toStatus(input.hasValidConsent) },
  {
    key: CHECKLIST_STEP_KEYS.subscription,
    status: toStatus(
      isForwardingActive({
        hasValidConsent: true,
        subscriptionState: input.subscriptionState,
      }),
    ),
  },
  { key: CHECKLIST_STEP_KEYS.contactNumber, status: toStatus(input.contactNumberCount > 0) },
];
