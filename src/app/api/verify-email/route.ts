import { confirmEmailToken } from "@/lib/verification-service";

export const dynamic = "force-dynamic";

/** Relative redirect, so the target never depends on request headers. */
const redirectTo = (path: string): Response =>
  new Response(null, {
    status: 303,
    headers: { Location: path, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });

/**
 * Opens an emailed verification link (`?uid=<userId>&token=<raw>`).
 * `confirmEmailToken` hashes the token, checks expiry, marks the email verified
 * and deletes the token in one transaction, then triggers the welcome email
 * when the phone is already verified. An already verified email creates no
 * new token and shows the confirmed result (Req 2.5, 2.6, 2.9, 7.1).
 */
export const GET = async (request: Request): Promise<Response> => {
  const params = new URL(request.url).searchParams;
  const uid = params.get("uid") ?? "";
  const token = params.get("token") ?? "";
  if (!uid || !token) return redirectTo("/verify?email=invalid");

  const result = await confirmEmailToken(uid, token);
  return redirectTo(
    result === "invalid" ? "/verify?email=invalid" : "/verify?email=confirmed",
  );
};
