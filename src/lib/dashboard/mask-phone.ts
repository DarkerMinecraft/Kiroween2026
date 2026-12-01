/** Masks a phone number for display, keeping only the last 4 digits. */
export const maskPhoneNumber = (value: string): string => {
  const digits = value.replace(/\D/g, "");
  return digits.length <= 4 ? "••••" : `••••${digits.slice(-4)}`;
};
