import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAuthProvider } from "./supabaseProvider";

// Authentication boundary. The Server Actions in authService.ts only talk to
// this interface, so the pages and forms do not depend on Supabase directly.
//
// getAuthProvider() returns null when Supabase is not configured (missing
// NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY). Every valid
// submission then reports "unavailable". There are no fake users, sessions or
// cookies.

export type SignInOutcome = "success" | "invalid_credentials" | "email_not_confirmed";
/**
 * "confirmation_required": a confirmation email was sent (or the address is
 * already registered: Supabase hides that, so the UI cannot reveal it either).
 * "account_created": email confirmation is disabled in the dashboard; the
 * account exists but no session is kept, so the user still has to sign in.
 */
export type RegisterOutcome = "confirmation_required" | "account_created" | "email_in_use" | "weak_password";
export type UpdatePasswordOutcome = "success" | "no_session" | "weak_password" | "same_password";

export interface AuthProvider {
  /** Verify credentials and start a session (sets the session cookies). Unconfirmed accounts never get a session. */
  signIn(input: { email: string; password: string; remember: boolean }): Promise<SignInOutcome>;
  /** Create the client account. Email confirmation is required before sign-in. */
  register(input: { firstName: string; lastName: string; email: string; password: string }): Promise<RegisterOutcome>;
  /** Send a reset link. Must not reveal whether the email belongs to an account. */
  requestPasswordReset(input: { email: string }): Promise<void>;
  /** Set a new password for the signed-in (recovery) session, then end all sessions. */
  updatePassword(input: { password: string }): Promise<UpdatePasswordOutcome>;
  /** End the current session and clear the session cookies. */
  signOut(): Promise<void>;
}

export async function getAuthProvider(): Promise<AuthProvider | null> {
  const supabase = await createSupabaseServerClient();
  return supabase ? createSupabaseAuthProvider(supabase) : null;
}
