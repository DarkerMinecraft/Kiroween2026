import { createAuthClient } from "better-auth/react";
import { usernameClient } from "better-auth/client/plugins";

/**
 * Better Auth client for use in React components.
 *
 * Exposes hooks and methods such as `signIn`, `signUp`, `signOut`, and
 * `useSession`. The base URL defaults to the current origin; set
 * NEXT_PUBLIC_BETTER_AUTH_URL to override it. `usernameClient` adds
 * `signIn.username`.
 */
export const authClient = createAuthClient({
  baseURL: process.env.NEXT_PUBLIC_BETTER_AUTH_URL,
  plugins: [usernameClient()],
});

export const { signIn, signUp, signOut, useSession } = authClient;
