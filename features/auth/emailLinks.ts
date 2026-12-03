// Parsing for the one-time links in Supabase auth emails. Shared by the pages
// (which decide whether to show the confirmation button or reset form) and the
// Server Actions (which re-validate before calling Supabase).
//
// Only the two flows this app implements are accepted, each on its own route:
// - /auth/confirm?token_hash=…&type=email      sign-up email confirmation
// - /reset-password?token_hash=…&type=recovery  password recovery
// Any other type (signup, magiclink, invite, email_change, …) is rejected, and
// there is no ?next= or redirect parameter: destinations are fixed in code.
//
// Token hashes are secrets. Never log them or put them in error messages.

export const CONFIRM_LINK_TYPE = "email";
export const RECOVERY_LINK_TYPE = "recovery";

// Supabase token hashes are hex, optionally prefixed with "pkce_".
const TOKEN_HASH = /^[A-Za-z0-9_-]{16,512}$/;

type Params = Record<string, string | string[] | undefined>;

function single(value: string | string[] | undefined | null): string | null {
  return typeof value === "string" ? value : null;
}

export function isTokenHash(value: unknown): value is string {
  return typeof value === "string" && TOKEN_HASH.test(value);
}

/** The token hash from a link, or null when the link is malformed or has the wrong type. */
export function parseEmailLink(params: Params, expectedType: typeof CONFIRM_LINK_TYPE | typeof RECOVERY_LINK_TYPE): string | null {
  const tokenHash = single(params.token_hash);
  const type = single(params.type);
  return type === expectedType && isTokenHash(tokenHash) ? tokenHash : null;
}

/** Reads the hidden token field posted by the confirmation and reset forms. */
export function readTokenHash(formData: FormData): string | null {
  const value = formData.get("token_hash");
  return isTokenHash(value) ? value : null;
}
