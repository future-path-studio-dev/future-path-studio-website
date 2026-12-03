import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/features/auth/redirects";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Email link handler for sign-up confirmation and password recovery.
//
// Supports both link formats:
// - token_hash + type (recommended for SSR: works even when the link is opened
//   in a different browser). Requires the email templates in
//   docs/AUTH_INTEGRATION.md.
// - code (PKCE, Supabase's default templates): only works in the browser that
//   started the flow, because the code verifier is stored in a cookie there.
//
// On success the session cookies are set and the visitor goes to `next`. On
// failure they go to /auth/error. No session is created for a failed link.

const OTP_TYPES: ReadonlySet<string> = new Set(["signup", "email", "recovery", "invite", "email_change", "magiclink"]);

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const code = searchParams.get("code");
  const next = safeNext(searchParams.get("next")) ?? (type === "recovery" ? "/reset-password" : "/client");

  const supabase = await createSupabaseServerClient();
  if (!supabase) return redirectTo(request, "/auth/error");

  let verified = false;
  try {
    if (tokenHash && type && OTP_TYPES.has(type)) {
      const { error } = await supabase.auth.verifyOtp({ type: type as EmailOtpType, token_hash: tokenHash });
      verified = !error;
      if (error) console.error("Email link verification failed", error.code ?? error.message);
    } else if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      verified = !error;
      if (error) console.error("Auth code exchange failed", error.code ?? error.message);
    }
  } catch (error) {
    console.error("Email link handling failed", error);
  }

  return redirectTo(request, verified ? next : "/auth/error");
}

function redirectTo(request: NextRequest, path: string) {
  const response = NextResponse.redirect(new URL(path, request.url));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
