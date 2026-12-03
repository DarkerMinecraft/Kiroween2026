import { sendEmail } from "@/lib/email";
import { logError } from "@/lib/log-redaction";

const formatDate = (date: Date): string =>
  date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

/**
 * Sends the scheduled-cancellation confirmation email. Best effort: a failure
 * is logged and never fails the cancellation (Req 9.13). Shared by the Settings
 * cancel and the Caregiver dashboard's per-Senior cancel (Req 9.14).
 */
export const sendCancellationEmail = async (to: string, periodEnd: Date): Promise<void> => {
  const date = formatDate(periodEnd);
  try {
    const result = await sendEmail({
      to,
      subject: "Your Mabel subscription will end",
      text: `Your Mabel subscription is set to cancel. Protection continues until ${date}, and no further charges will be made after that. You can keep your subscription any time before then from Settings.`,
      html: `<p>Your Mabel subscription is set to cancel. Protection continues until <strong>${date}</strong>, and no further charges will be made after that.</p><p>You can keep your subscription any time before then from Settings.</p>`,
    });
    if (!result.ok) logError("cancellation email not sent", { reason: result.reason });
  } catch (error) {
    logError("cancellation email failed", error);
  }
};
