export type SignInIdentifier =
  | { kind: "email"; value: string }
  | { kind: "username"; value: string };

/**
 * Classifies the single "Email or username" sign-in field. Anything with an
 * `@` is an email; everything else is a username (usernames cannot contain `@`).
 */
export const classifyIdentifier = (value: string): SignInIdentifier => {
  const trimmed = value.trim();
  return trimmed.includes("@")
    ? { kind: "email", value: trimmed }
    : { kind: "username", value: trimmed };
};
