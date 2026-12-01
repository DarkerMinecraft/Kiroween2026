export type ApprovedSource = "FTC" | "FBI IC3";

export interface Statistic {
  /** Stable unique key for rendering (sourceUrl alone is not unique per entry). */
  readonly id: string;
  /** The headline figure as displayed in the source, e.g. "$4.885 billion". */
  readonly value: string;
  /** What the figure measures, including population, in the source's terms. */
  readonly label: string;
  readonly source: ApprovedSource;
  /** Reporting year or period as stated by the source, e.g. "2024". */
  readonly period: string;
  /** Link to the source document the figure was confirmed against. */
  readonly sourceUrl: string;
}

const FTC_OLDER_CONSUMERS_REPORT_URL =
  "https://www.ftc.gov/system/files/ftc_gov/pdf/P144400-OlderAdultsReportDec2025.pdf";
const IC3_2024_REPORT_URL =
  "https://www.ic3.gov/AnnualReport/Reports/2024_IC3Report.pdf";

/**
 * Each entry was confirmed against the document at its sourceUrl:
 * - FTC "Protecting Older Consumers 2024-2025" (Dec 1, 2025), report section IV
 *   (PDF p.21): reported losses from people 60 and older "totaled nearly $2.4 billion".
 * - FBI 2024 IC3 Annual Report, p.27 "Complaints Filed by Individuals 60+":
 *   147,127 complaints and $4.885 billion in losses.
 * These are reported figures only; no causal claims are made.
 */
export const STATISTICS: readonly Statistic[] = [
  {
    id: "ftc-2024-reported-losses-60-plus",
    value: "Nearly $2.4 billion",
    label:
      "in fraud losses reported to the FTC by people aged 60 and older",
    source: "FTC",
    period: "2024",
    sourceUrl: FTC_OLDER_CONSUMERS_REPORT_URL,
  },
  {
    id: "ic3-2024-reported-losses-60-plus",
    value: "$4.885 billion",
    label: "in losses reported in complaints filed with the FBI IC3 by people aged 60 and older",
    source: "FBI IC3",
    period: "2024",
    sourceUrl: IC3_2024_REPORT_URL,
  },
  {
    id: "ic3-2024-complaints-60-plus",
    value: "147,127",
    label: "complaints filed with the FBI IC3 by people aged 60 and older",
    source: "FBI IC3",
    period: "2024",
    sourceUrl: IC3_2024_REPORT_URL,
  },
];
