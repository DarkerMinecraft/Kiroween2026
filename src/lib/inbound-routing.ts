/**
 * Pure routing decision for an inbound call to a Protection_Number.
 *
 * No IO and no access to the webhook envelope: a Direct_Dial_Call and a
 * Forwarded_Call with the same caller get the same decision.
 *
 * Order: Forwarding_Gate, Personal_Number validity, Loop_Call, then
 * classification (blocked, saved, unknown).
 */

import {
  classifyCaller,
  CALLER_CLASSES,
  type ClassifiableNumber,
  type UnknownCaller,
} from "./call-classification";
import { matchesKnownContact, normalizeToE164, type DefaultRegion } from "./phone";

export const INBOUND_ROUTES = {
  seniorUnknown: "senior_unknown",
  gateInactive: "gate_inactive",
  personalNumberMissing: "personal_number_missing",
  loop: "loop",
  blocked: "blocked",
  saved: "saved",
  unknown: "unknown",
} as const;

export interface InboundRouteInput<
  TContact extends ClassifiableNumber = ClassifiableNumber,
> {
  readonly rawCaller: string;
  /** ProtectionNumber.personalNumber; empty or malformed counts as missing. */
  readonly personalNumber: string | null;
  readonly gateActive: boolean;
  readonly defaultRegion: DefaultRegion;
  readonly blockedNumbers: readonly ClassifiableNumber[];
  readonly savedContacts: readonly TContact[];
}

export type InboundRouteDecision<
  TContact extends ClassifiableNumber = ClassifiableNumber,
> =
  | { readonly route: typeof INBOUND_ROUTES.gateInactive }
  | { readonly route: typeof INBOUND_ROUTES.personalNumberMissing }
  | { readonly route: typeof INBOUND_ROUTES.loop; readonly callerE164: string }
  | { readonly route: typeof INBOUND_ROUTES.blocked; readonly callerE164: string }
  | {
      readonly route: typeof INBOUND_ROUTES.saved;
      readonly callerE164: string;
      readonly contact: TContact;
    }
  | {
      readonly route: typeof INBOUND_ROUTES.unknown;
      readonly classification: UnknownCaller;
    };

/** True for a plus-prefixed, valid E.164 Personal_Number. */
export const isUsablePersonalNumber = (value: string | null): value is string => {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed.startsWith("+")) return false;
  // Region is irrelevant for a plus-prefixed number.
  return normalizeToE164(trimmed, "US").ok;
};

export const decideInboundRoute = <TContact extends ClassifiableNumber = ClassifiableNumber>(
  input: InboundRouteInput<TContact>,
): InboundRouteDecision<TContact> => {
  if (!input.gateActive) return { route: INBOUND_ROUTES.gateInactive };

  if (!isUsablePersonalNumber(input.personalNumber)) {
    return { route: INBOUND_ROUTES.personalNumberMissing };
  }

  const personal = normalizeToE164(input.personalNumber.trim(), input.defaultRegion);
  const caller = normalizeToE164(input.rawCaller, input.defaultRegion);
  if (personal.ok && caller.ok && matchesKnownContact(caller.e164, personal.e164)) {
    return { route: INBOUND_ROUTES.loop, callerE164: caller.e164 };
  }

  const classification = classifyCaller<TContact>({
    rawNumber: input.rawCaller,
    defaultRegion: input.defaultRegion,
    blockedNumbers: input.blockedNumbers,
    savedContacts: input.savedContacts,
  });

  if (classification.callerClass === CALLER_CLASSES.blocked) {
    return { route: INBOUND_ROUTES.blocked, callerE164: classification.e164 };
  }
  if (classification.callerClass === CALLER_CLASSES.saved) {
    return {
      route: INBOUND_ROUTES.saved,
      callerE164: classification.e164,
      contact: classification.match,
    };
  }
  return { route: INBOUND_ROUTES.unknown, classification };
};
