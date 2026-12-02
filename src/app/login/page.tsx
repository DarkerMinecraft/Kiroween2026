"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { signIn } from "@/lib/auth-client";
import { registerCaregiver, resolvePostAuthPath } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { MabelMark } from "@/components/landing/site-nav";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Sign-in / sign-up page (`/login`).
 *
 * The dedicated authentication surface for the app. Sign-up registers a new
 * Caregiver through the `registerCaregiver` server action (which creates the
 * account AND its CaregiverProfile, so the account has a role), then signs in
 * to establish the session. Sign-in uses the Better Auth client directly.
 * After either flow succeeds, `resolvePostAuthPath` resolves the account's
 * role on the server, sets the proxy's role hint cookie, and returns the
 * matching dashboard path.
 *
 * Unauthenticated visitors are routed here by `proxy.ts` when they hit a
 * protected dashboard route; authenticated visitors are redirected away from
 * this page by the same proxy.
 *
 * The `?mode=signup` search param opens the page in sign-up mode (linked from
 * the home page's "Create an account" call-to-action); any other value opens
 * sign-in mode. Reading search params requires a Suspense boundary, so the
 * form lives in `LoginForm` and the default export wraps it.
 *
 * Next.js requires the page component to be the file's default export, defined
 * as an arrow-function const per the workspace App Router file-convention
 * exception.
 */

/**
 * Performs a full-page navigation to `path`. Using `window.location` rather
 * than the Next router avoids the client-side RSC refresh round-trip that fails
 * under Cache Components right after authentication.
 */
const redirectToDashboard = (path: string): void => {
  window.location.assign(path);
};
/** The sign-in / sign-up form, split out so it can read search params inside Suspense. */
const LoginForm = () => {
  const searchParams = useSearchParams();
  const isSignUp = searchParams.get("mode") === "signup";

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [contactNumber, setContactNumber] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSignIn = async () => {
    setLoading(true);
    const { error } = await signIn.email({ email, password });
    if (error) {
      setLoading(false);
      toast.error(error.message ?? "Sign in failed");
      return;
    }
    toast.success("Signed in");
    // Resolve the role-specific dashboard and set the proxy's role hint
    // cookie, then navigate with a full-page load to avoid the Cache Components
    // client-side refresh failure after authentication.
    redirectToDashboard(await resolvePostAuthPath());
  };

  const handleSignUp = async () => {
    setLoading(true);

    // Register through the server action rather than the raw Better Auth
    // client: `registerCaregiver` creates the account AND exactly one
    // CaregiverProfile in one step. Without that profile `resolveRole` returns
    // null and the Caregiver_Dashboard redirects back to `/`, so a client-only
    // `signUp.email` would leave the new account unable to reach any dashboard.
    const result = await registerCaregiver({
      name,
      email,
      password,
      contactNumber,
    });
    if (!result.ok) {
      setLoading(false);
      toast.error(result.message);
      return;
    }

    // The server action creates the account but does not establish a browser
    // session, so sign in with the same credentials to set the session cookie
    // before navigating to the dashboard.
    const { error } = await signIn.email({ email, password });
    if (error) {
      setLoading(false);
      // The account exists; signing in is all that remains. Point the user at
      // the sign-in form rather than silently failing.
      toast.error(error.message ?? "Account created — please sign in");
      return;
    }

    toast.success("Account created");
    // Full-page navigation to the role dashboard; see `handleSignIn` for why
    // a hard redirect is used instead of `router.push`/`refresh`.
    redirectToDashboard(await resolvePostAuthPath());
  };

  const inputClass = "h-11 rounded-xl bg-card px-3.5 text-base";
  return (
    <div className="w-full max-w-sm">
      <Link href="/" className="mb-8 flex items-center gap-3 text-ink no-underline">
        <MabelMark />
        <span className="font-serif text-[26px] font-semibold tracking-[-0.01em]">Mabel</span>
      </Link>
      <p className="mb-3 font-mono text-xs tracking-[0.12em] text-lamp-text uppercase">
        {isSignUp ? "New account" : "Caregiver sign in"}
      </p>
      <h1 className="font-serif text-4xl font-medium tracking-[-0.02em] text-ink">
        {isSignUp ? "Create your account" : "Welcome back"}
      </h1>
      <p className="mt-3 text-[15px] leading-relaxed text-body">
        {isSignUp
          ? "Sign up to start protecting the calls of the people you care for."
          : "Sign in to manage call protection for your seniors."}
      </p>

      <div className="mt-8 space-y-4 rounded-2xl border border-line bg-card p-5">
        {isSignUp && (
          <div className="space-y-2">
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ada Lovelace"
            />
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            className={inputClass}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="ada@example.com"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            className={inputClass}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />
        </div>
        {isSignUp && (
          <div className="space-y-2">
            <Label htmlFor="contactNumber">Your phone number</Label>
            <Input
              id="contactNumber"
              type="tel"
              className={inputClass}
              value={contactNumber}
              onChange={(e) => setContactNumber(e.target.value)}
              placeholder="+1 555 010 0100"
            />
            <p className="text-[13px] text-muted-foreground">
              We call this number if a suspicious call is detected.
            </p>
          </div>
        )}
        <Button
          onClick={isSignUp ? handleSignUp : handleSignIn}
          disabled={loading}
          className="h-auto min-h-11 w-full rounded-full bg-navy px-6 text-base font-semibold text-white hover:bg-ink"
        >
          {isSignUp ? "Create account" : "Sign in"}
        </Button>
      </div>

      <p className="mt-5 text-center text-sm text-body">
        {isSignUp ? (
          <>
            Already have an account?{" "}
            <Link href="/login" className="text-navy underline-offset-4 hover:underline">
              Sign in
            </Link>
          </>
        ) : (
          <>
            New here?{" "}
            <Link
              href="/login?mode=signup"
              className="text-navy underline-offset-4 hover:underline"
            >
              Create an account
            </Link>
          </>
        )}
      </p>
    </div>
  );
};

const LoginPage = () => (
  <main className="flex flex-1 items-center justify-center bg-paper px-4 py-10">
    <Suspense>
      <LoginForm />
    </Suspense>
  </main>
);

export default LoginPage;
