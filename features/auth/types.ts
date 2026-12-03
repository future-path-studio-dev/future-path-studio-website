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
  | { status: Extra };

/** "unconfirmed": correct credentials, but the email address is not confirmed yet. */
export type LoginResult = AuthResult<LoginField, "unconfirmed">;
/** "confirmation_required": a confirmation email was sent. "success": account created without confirmation. */
export type RegisterResult = AuthResult<RegisterField, "confirmation_required">;
export type ForgotResult = AuthResult<ForgotField>;
/** "expired": no valid recovery session (the reset link expired or was already used). */
export type ResetResult = AuthResult<ResetField, "expired">;
export type SignOutResult = { status: "idle" } | { status: "unavailable" } | { status: "error" };

export const idleResult = { status: "idle" } as const;
