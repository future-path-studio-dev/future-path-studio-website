import "server-only";

import type { AuthError, SupabaseClient } from "@supabase/supabase-js";
import { getSiteUrl } from "@/lib/supabase/config";
import type { AuthProvider } from "./provider";

// Supabase Auth implementation of AuthProvider. Expected outcomes (wrong
// password, unconfirmed email, weak password) are returned; anything else is
// thrown so the Server Action reports a generic error and logs the details.

function hasCode(error: AuthError, ...codes: string[]): boolean {
  return typeof error.code === "string" && codes.includes(error.code);
}

/** Absolute link to the confirmation route, or undefined to use the dashboard Site URL. */
function confirmUrl(next: string): string | undefined {
  const site = getSiteUrl();
  return site ? `${site}/auth/confirm?next=${encodeURIComponent(next)}` : undefined;
}

export function createSupabaseAuthProvider(supabase: SupabaseClient): AuthProvider {
  return {
    async signIn({ email, password }) {
      // "remember" is accepted by the interface but not applied yet: Supabase
      // session cookies are persistent. See docs/AUTH_INTEGRATION.md.
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        if (hasCode(error, "invalid_credentials") || (error.status === 400 && /invalid login credentials/i.test(error.message))) {
          return "invalid_credentials";
        }
        if (hasCode(error, "email_not_confirmed")) return "email_not_confirmed";
        throw error;
      }
      // Defence in depth: if the project ever allows unconfirmed sign-in, an
      // account awaiting confirmation still must not keep a session.
      if (!data.user?.email_confirmed_at) {
        await supabase.auth.signOut({ scope: "local" });
        return "email_not_confirmed";
      }
      return "success";
    },

    async register({ firstName, lastName, email, password }) {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          // user_metadata is editable by the user: use it for display names
          // only, never for roles or permissions.
          data: { first_name: firstName, last_name: lastName },
          emailRedirectTo: confirmUrl("/client"),
        },
      });
      if (error) {
        if (hasCode(error, "user_already_exists", "email_exists")) return "email_in_use";
        if (hasCode(error, "weak_password")) return "weak_password";
        throw error;
      }
      if (data.session) {
        // Confirmation is disabled in the dashboard. Do not treat the new
        // account as signed in; the user signs in explicitly.
        await supabase.auth.signOut({ scope: "local" });
        return "account_created";
      }
      // With confirmation enabled, an existing address returns an obfuscated
      // user and no error, so this branch also covers that case.
      return "confirmation_required";
    },

    async requestPasswordReset({ email }) {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: confirmUrl("/reset-password") });
      if (error) throw error;
    },

    async updatePassword({ password }) {
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) return "no_session";

      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        if (hasCode(error, "same_password")) return "same_password";
        if (hasCode(error, "weak_password")) return "weak_password";
        if (hasCode(error, "session_not_found", "session_expired", "refresh_token_not_found")) return "no_session";
        throw error;
      }

      // Revoke every session (including any an attacker may hold) so the user
      // signs in again with the new password.
      const { error: signOutError } = await supabase.auth.signOut({ scope: "global" });
      if (signOutError) console.error("Sign-out after password update failed", signOutError);
      return "success";
    },

    async signOut() {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
    },
  };
}
