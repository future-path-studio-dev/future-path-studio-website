import type { FieldErrors, ForgotField, LoginField, RegisterField, ResetField } from "./validation";

// "unavailable" means no authentication provider is configured. The UI must
// never treat it as success. Passwords are never echoed back to the browser.
// Extra holds the statuses specific to one form.
export type AuthResult<F extends string, Extra extends string = never> =
  | { status: "idle" }
  | { status: "invalid"; errors: FieldErrors<F> }
  | { status: "unavailable" }
  | { status: "rejected" }
  | { status: "error" }
  | { status: "success" }
  /** Too many attempts from this connection or for this account (S2). */
  | { status: "rate_limited" }
  /** The CAPTCHA was missing, expired or rejected (S1). */
  | { status: "captcha_failed" }
  | { status: Extra };

/** "unconfirmed": correct credentials, but the email address is not confirmed yet. */
export type LoginResult = AuthResult<LoginField, "unconfirmed">;
/** "confirmation_required": a confirmation email was sent. "success": account created without confirmation. */
export type RegisterResult = AuthResult<RegisterField, "confirmation_required">;
export type ForgotResult = AuthResult<ForgotField>;
/**
 * "expired": the reset link is invalid, expired or already used (or Supabase
 * demanded reauthentication). "password_rejected": the link was valid and is now
 * used up, but Supabase rejected the new password. "success_sessions_active":
 * the password changed, but other sessions could not be revoked.
 */
export type ResetResult = AuthResult<ResetField, "expired" | "password_rejected" | "success_sessions_active">;
/** Email confirmation succeeds by redirecting to /auth/confirmed. */
export type ConfirmResult =
  | { status: "idle" }
  | { status: "invalid_link" }
  | { status: "unavailable" }
  | { status: "error" }
  | { status: "rate_limited" };
export type SignOutResult = { status: "idle" } | { status: "unavailable" } | { status: "error" };

export const idleResult = { status: "idle" } as const;
