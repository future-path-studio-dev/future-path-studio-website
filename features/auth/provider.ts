import "server-only";

import { createIsolatedSupabaseClient, createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAuthProvider } from "./supabaseProvider";

// Authentication boundary. The Server Actions in authService.ts only talk to
// this interface, so the pages and forms do not depend on Supabase directly.
//
// getAuthProvider() returns null when Supabase is not configured (missing
// NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY). Every valid
// submission then reports "unavailable". There are no fake users, sessions or
// cookies.

/**
 * "captcha_failed": Supabase Auth rejected the CAPTCHA token (CAPTCHA enabled
 * in the dashboard). "rate_limited": Supabase's own rate limit was reached.
 */
export type ProtectionOutcome = "captcha_failed" | "rate_limited";
export type SignInOutcome = "success" | "invalid_credentials" | "email_not_confirmed" | ProtectionOutcome;
/**
 * "confirmation_required": a confirmation email was sent (or the address is
 * already registered: Supabase hides that, so the UI cannot reveal it either).
 * "account_created": email confirmation is disabled in the dashboard; the
 * account exists but no session is kept, so the user still has to sign in.
 */
export type RegisterOutcome = "confirmation_required" | "account_created" | "email_in_use" | "weak_password" | ProtectionOutcome;
/** "sent" is also returned for unknown addresses: Supabase does not reveal which accounts exist. */
export type PasswordResetRequestOutcome = "sent" | ProtectionOutcome;
export type ConfirmEmailOutcome = "confirmed" | "invalid_link";
/**
 * "invalid_link": the recovery token is invalid, expired or already used.
 * "password_rejected": the token was valid (and is now used up) but Supabase
 * rejected the password (too weak, or the same as the current one).
 * "reauthentication_needed": Supabase demanded reauthentication even for a
 * freshly verified recovery; the change is refused and a new link is required.
 * "success_sessions_not_revoked": the password changed, but revoking the
 * account's other sessions failed; the user must be told.
 */
export type ResetPasswordOutcome =
  | "success"
  | "success_sessions_not_revoked"
  | "invalid_link"
  | "password_rejected"
  | "reauthentication_needed";

export interface AuthProvider {
  /** Verify credentials and start a session (sets the session cookies). Unconfirmed accounts never get a session. */
  signIn(input: { email: string; password: string; captchaToken?: string }): Promise<SignInOutcome>;
  /** Create the client account. Email confirmation is required before sign-in. */
  register(input: { firstName: string; lastName: string; email: string; password: string; captchaToken?: string }): Promise<RegisterOutcome>;
  /** Send a reset link. Must not reveal whether the email belongs to an account. */
  requestPasswordReset(input: { email: string; captchaToken?: string }): Promise<PasswordResetRequestOutcome>;
  /** Confirm an email address from a one-time link. Never signs the visitor in or changes their cookies. */
  confirmEmail(input: { tokenHash: string }): Promise<ConfirmEmailOutcome>;
  /**
   * Verify a one-time recovery link and set the new password in the same
   * request, then revoke the refresh tokens of every session for that account
   * (issued access tokens stay valid until they expire). An existing signed-in
   * session is never enough to change the password.
   */
  resetPassword(input: { tokenHash: string; password: string }): Promise<ResetPasswordOutcome>;
  /** End the current session and clear the session cookies. */
  signOut(): Promise<void>;
}

export async function getAuthProvider(): Promise<AuthProvider | null> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;
  return createSupabaseAuthProvider(supabase, () => {
    const isolated = createIsolatedSupabaseClient();
    if (!isolated) throw new Error("Supabase is not configured");
    return isolated;
  });
}
