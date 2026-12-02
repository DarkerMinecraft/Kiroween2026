import { LocalTime } from "@/components/dashboard/local-time";
import {
  NO_MESSAGE_TEXT,
  chooseOutcomeValue,
  deriveRiskLabel,
  isMessageTaken,
  parseReportDetails,
} from "@/lib/dashboard/call-display";
import { labelForDisposition } from "@/lib/dashboard/disposition-labels";
import { maskPhoneNumber } from "@/lib/dashboard/mask-phone";
import type { CallRecordView } from "@/lib/dashboard/caregiver";

const MONO_LABEL = "font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase";

/**
 * One Call_Record in the history (Req 9.3): caller, time, outcome badge, risk,
 * the caller's message, the AI report, and any red-flag sentences. Calls the
 * Listener flagged get the "Scam warning" badge in the alert colour.
 */
export const CallRecordRow = ({ record }: { readonly record: CallRecordView }) => {
  const risk = deriveRiskLabel(record);
  const parsed = parseReportDetails(record.report?.reasonText);
  const outcomeInput = {
    screeningOutcome: record.screeningOutcome,
    disposition: record.disposition,
    sessionOutcome: record.sessionOutcome,
    reportOutcome: parsed.outcome,
  };
  const messageTaken = isMessageTaken(outcomeInput);
  const outcomeLabel = labelForDisposition(chooseOutcomeValue(outcomeInput));

  return (
    <li className="rounded-2xl border border-line bg-card px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3.5">
          {risk.isWarning ? (
            <span className="mt-0.5 inline-block rounded-full bg-alert px-2.5 py-1 text-[13px] font-semibold whitespace-nowrap text-white">
              {risk.text}
            </span>
          ) : (
            <span className="mt-0.5 inline-block rounded-full border border-wire px-2.5 py-1 text-[13px] whitespace-nowrap">
              {outcomeLabel}
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate text-base font-semibold">
              {record.knownContactName ?? maskPhoneNumber(record.callerNumber)}
            </p>
            <p className="mt-0.5 font-mono text-xs text-muted-foreground">
              {record.knownContactName ? `${maskPhoneNumber(record.callerNumber)} · ` : ""}
              {risk.isWarning ? `Outcome: ${outcomeLabel}` : null}
              {!risk.isWarning && risk.text ? `Risk: ${risk.text}` : null}
              {record.screeningOutcome !== record.disposition && !messageTaken
                ? ` · Screening: ${labelForDisposition(record.screeningOutcome)}`
                : null}
            </p>
          </div>
        </div>
        <span className="font-mono text-[13px] text-muted-foreground">
          <LocalTime iso={record.startedAt.toISOString()} />
        </span>
      </div>

      {messageTaken ? (
        <div className="mt-3.5">
          <p className="text-xs font-semibold">Message</p>
          <p className="mt-1 rounded-[10px] bg-sand px-3.5 py-3 text-[15px] leading-normal whitespace-pre-line">
            {parsed.message ?? NO_MESSAGE_TEXT}
          </p>
        </div>
      ) : null}

      {record.report ? (
        record.report.available ? (
          <div className="mt-3.5 space-y-1 text-sm leading-normal text-body">
            <p>
              <span className="font-semibold text-ink">Said:</span>{" "}
              {record.report.statedPurpose}
            </p>
            <p className="whitespace-pre-line">{record.report.reasonText}</p>
          </div>
        ) : (
          <p className="mt-3.5 text-sm text-muted-foreground">
            Report unavailable for this call.
          </p>
        )
      ) : null}

      {record.flaggedEvents.length > 0 ? (
        <div className="mt-3.5">
          <p className={`mb-2.5 ${MONO_LABEL}`}>Flagged during the call</p>
          <ul className="space-y-2.5 text-sm leading-normal">
            {record.flaggedEvents.map((event) => (
              <li key={event.id}>
                {event.redFlagSentence}
                {event.riskScore !== null ? (
                  <span className="ml-1.5 font-mono text-xs text-lamp-text">
                    (risk {event.riskScore})
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
};
