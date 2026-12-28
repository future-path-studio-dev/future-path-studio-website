import "server-only";

import type { AuthError, SupabaseClient } from "@supabase/supabase-js";
import { CONFIRM_LINK_TYPE, RECOVERY_LINK_TYPE } from "./emailLinks";
import type { AuthProvider } from "./provider";

// Supabase Auth implementation of AuthProvider. Expected outcomes (wrong
// password, unconfirmed email, invalid link, weak password) are returned;
// anything else is thrown so the Server Action reports a generic error.
//
// Email links are verified with an isolated client (no cookies). Email links in
// the Supabase templates are built from {{ .SiteURL }}, so no redirect URL is
// sent from here: a redirect URL supplied by anyone calling the Auth API directly
// cannot change where the emailed link points. See docs/AUTH_INTEGRATION.md.

function hasCode(error: AuthError, ...codes: string[]): boolean {
  return typeof error.code === "string" && codes.includes(error.code);
}

/** CAPTCHA and rate-limit refusals from Supabase Auth, or null for any other error. */
function protectionOutcome(error: AuthError): "captcha_failed" | "rate_limited" | null {
  if (hasCode(error, "captcha_failed")) return "captcha_failed";
  if (hasCode(error, "over_request_rate_limit", "over_email_send_rate_limit") || error.status === 429) return "rate_limited";
  return null;
}

/** Supabase answers an invalid, expired or used token with a 4xx status. */
function isLinkRejection(error: AuthError): boolean {
  return typeof error.status === "number" && error.status >= 400 && error.status < 500;
}

/** Revokes only the session held by this (isolated) client. Never throws; logs codes only. */
async function revokeThisSession(client: SupabaseClient, label: string): Promise<void> {
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) console.error(`Revoking the ${label} session failed`, error.code ?? error.status);
}

export function createSupabaseAuthProvider(supabase: SupabaseClient, isolatedClient: () => SupabaseClient): AuthProvider {
  return {
    async signIn({ email, password, captchaToken }) {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
        ...(captchaToken ? { options: { captchaToken } } : {}),
      });
      if (error) {
        const protection = protectionOutcome(error);
        if (protection) return protection;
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

    async register({ firstName, lastName, email, password, captchaToken }) {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        // user_metadata is editable by the user: use it for display names
        // only, never for roles or permissions.
        options: { data: { first_name: firstName, last_name: lastName }, ...(captchaToken ? { captchaToken } : {}) },
      });
      if (error) {
        const protection = protectionOutcome(error);
        if (protection) return protection;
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

    async requestPasswordReset({ email, captchaToken }) {
      const { error } = captchaToken
        ? await supabase.auth.resetPasswordForEmail(email, { captchaToken })
        : await supabase.auth.resetPasswordForEmail(email);
      if (error) {
        const protection = protectionOutcome(error);
        if (protection) return protection;
        throw error;
      }
      return "sent";
    },

    async confirmEmail({ tokenHash }) {
      const client = isolatedClient();
      const { data, error } = await client.auth.verifyOtp({ type: CONFIRM_LINK_TYPE, token_hash: tokenHash });
      if (error) {
        if (isLinkRejection(error)) return "invalid_link";
        throw error;
      }
      // Verification confirms the address and returns a new session that only
      // exists in this client's memory. Revoke just that session ("local"):
      // the visitor signs in with their own password, so a confirmation link
      // sent by someone else cannot sign them into that person's account.
      // The account's other sessions are not affected.
      if (data.session) await revokeThisSession(client, "confirmation");
      return "confirmed";
    },

    async resetPassword({ tokenHash, password }) {
      const client = isolatedClient();
      const { data, error } = await client.auth.verifyOtp({ type: RECOVERY_LINK_TYPE, token_hash: tokenHash });
      if (error || !data.session) {
        if (!error || isLinkRejection(error)) return "invalid_link";
        throw error;
      }

      let updateError: AuthError | null;
      try {
        ({ error: updateError } = await client.auth.updateUser({ password }));
      } catch (thrown) {
        await revokeThisSession(client, "recovery");
        throw thrown;
      }
      if (updateError) {
        // The token is used up either way; do not leave the recovery session alive.
        await revokeThisSession(client, "recovery");
        if (hasCode(updateError, "weak_password", "same_password")) return "password_rejected";
        if (hasCode(updateError, "reauthentication_needed", "reauthentication_not_valid")) return "reauthentication_needed";
        throw updateError;
      }

      // The password changed. Revoke the refresh tokens of every session for
      // the account (including any an attacker may hold). Access tokens that
      // were already issued stay valid until they expire (JWT expiry, 1 hour by
      // default), so this is not an instant sign-out everywhere.
      for (let attempt = 1; attempt <= 2; attempt++) {
        const { error: globalError } = await client.auth.signOut({ scope: "global" });
        if (!globalError) return "success";
        console.error(`Global sign-out after password reset failed (attempt ${attempt})`, globalError.code ?? globalError.status);
      }
      // A failed global sign-out keeps the local session, so at least revoke
      // the recovery session, then tell the user other sessions may remain.
      await revokeThisSession(client, "recovery");
      return "success_sessions_not_revoked";
    },

    async signOut() {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
    },
  };
}
