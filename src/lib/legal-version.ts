import { LEGAL_LAST_UPDATED } from "@/lib/legal";

/** The document set an Acceptance_Record covers. Always both today. */
export const ACCEPTANCE_DOCUMENT_SET = "terms_and_privacy";

/** True when `version` is the live Legal_Version. */
export const isCurrentLegalVersion = (version: string): boolean =>
  version === LEGAL_LAST_UPDATED;
