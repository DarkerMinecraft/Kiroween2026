"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { signIn } from "@/lib/auth-client";
import { registerAccount, resolvePostAuthPath } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { MabelMark } from "@/components/landing/site-nav";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SIGNUPS_CLOSED_MESSAGE, signupsOpen } from "@/lib/signups";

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
 * sign-in mode. While public sign-ups are closed (see `@/lib/signups`), a
 * `?mode=signup` visit shows the sign-in form with a "not accepting new
 * accounts" notice, and the "Create an account" link is hidden. Reading
 * search params requires a Suspense boundary, so the form lives in
 * `LoginForm` and the default export wraps it.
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

type AccountRole = "caregiver" | "partner";

const ROLE_OPTIONS: ReadonlyArray<{ value: AccountRole; label: string }> = [
  { value: "caregiver", label: "Caregiver" },
  { value: "partner", label: "Partner" },
];

/** The sign-in / sign-up form, split out so it can read search params inside Suspense. */
const LoginForm = () => {
  const searchParams = useSearchParams();
  const signUpRequested = searchParams.get("mode") === "signup";
  const canSignUp = signupsOpen();
  const isSignUp = canSignUp && signUpRequested;

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [role, setRole] = useState<AccountRole>("caregiver");
  const [loading, setLoading] = useState(false);

  const handleSignIn = async () => {
    setLoading(true);
    const { error } = await signIn.email({ email: email.trim(), password });
    if (error) {
      setLoading(false);
      toast.error(error.message ?? "Sign in failed");
      return;
    }
    toast.success("Signed in");
    // Resolve the role-specific dashboard and set the proxy's role hint
    // cookie, then navigate with a full-page load to avoid the Cache Components
    // client-side refresh failure after authentication.
    // If the action call fails, `/post-auth` resolves the role on navigation.
    let path = "/post-auth";
    try {
      path = await resolvePostAuthPath();
    } catch {
      path = "/post-auth";
    }
    redirectToDashboard(path);
  };

  const handleSignUp = async () => {
    setLoading(true);
    setPhoneError(null);

    // Register through the server action rather than the raw Better Auth
    // client: `registerAccount` creates the account AND exactly one role
    // profile (Caregiver or Partner) in one step. Without that profile the
    // account has no role, so a client-only `signUp.email` would leave it
    // unable to reach any dashboard.
    const result = await registerAccount({
      role,
      name,
      email,
      password,
      phoneNumber,
    });
    if (!result.ok) {
      setLoading(false);
      if (result.field === "phoneNumber") setPhoneError(result.message);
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
    // A new account is never verified yet, so go straight to the verification
    // page (Req 4.1). Full-page navigation; see `handleSignIn` for why a hard
    // redirect is used instead of `router.push`/`refresh`.
    redirectToDashboard("/verify");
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

      {signUpRequested && !canSignUp && (
        <p
          role="status"
          className="mt-6 rounded-xl border border-line bg-card px-4 py-3 text-[15px] leading-relaxed text-body"
        >
          {SIGNUPS_CLOSED_MESSAGE} If you already have an account, sign in below.
        </p>
      )}

      <div className="mt-8 space-y-4 rounded-2xl border border-line bg-card p-5">
        {isSignUp && (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">I am a</legend>
            <div className="grid grid-cols-2 gap-2">
              {ROLE_OPTIONS.map((option) => (
                <label
                  key={option.value}
                  className={`flex min-h-11 cursor-pointer items-center justify-center rounded-full border px-4 text-sm font-medium focus-within:ring-2 focus-within:ring-ring ${
                    role === option.value
                      ? "border-navy bg-navy text-white"
                      : "border-line bg-card text-ink"
                  }`}
                >
                  <input
                    type="radio"
                    name="role"
                    value={option.value}
                    checked={role === option.value}
                    onChange={() => setRole(option.value)}
                    className="sr-only"
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}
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
            autoComplete="email"
            autoCapitalize="none"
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
            <Label htmlFor="phoneNumber">Phone number</Label>
            <Input
              id="phoneNumber"
              name="phoneNumber"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              aria-invalid={phoneError !== null}
              aria-describedby="phoneNumber-help"
              className={inputClass}
              value={phoneNumber}
              onChange={(e) => {
                setPhoneNumber(e.target.value);
                setPhoneError(null);
              }}
              placeholder="+1 555 123 4567"
            />
            {phoneError && (
              <p role="alert" className="text-[13px] font-medium text-alert">
                {phoneError}
              </p>
            )}
            <p id="phoneNumber-help" className="text-[13px] text-muted-foreground">
              We text a code to confirm this number.
              {role === "caregiver" && " We also call it if a suspicious call is detected."}
            </p>
          </div>
        )}
        {isSignUp && (
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            By creating an account you agree to the{" "}
            <Link href="/terms" target="_blank" className="text-navy underline underline-offset-4">
              Terms of Service
            </Link>{" "}
            and acknowledge the{" "}
            <Link href="/privacy" target="_blank" className="text-navy underline underline-offset-4">
              Privacy Policy
            </Link>
            .
          </p>
        )}
        <Button
          onClick={isSignUp ? handleSignUp : handleSignIn}
          disabled={loading}
          className="h-auto min-h-11 w-full rounded-full bg-navy px-6 text-base font-semibold text-white hover:bg-ink"
        >
          {isSignUp ? "Create account" : "Sign in"}
        </Button>
      </div>

      {!isSignUp && (
        <p className="mt-5 text-center text-sm text-body">
          <Link
            href="/reset-password"
            className="inline-flex min-h-11 items-center text-navy underline-offset-4 hover:underline"
          >
            Forgot your password, or never chose one?
          </Link>
        </p>
      )}

      <p className="mt-2 text-center text-sm text-body">
        {isSignUp ? (
          <>
            Already have an account?{" "}
            <Link href="/login" className="text-navy underline-offset-4 hover:underline">
              Sign in
            </Link>
          </>
        ) : canSignUp ? (
          <>
            New here?{" "}
            <Link
              href="/login?mode=signup"
              className="text-navy underline-offset-4 hover:underline"
            >
              Create an account
            </Link>
          </>
        ) : null}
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
