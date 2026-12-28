// Options for the Supabase session cookies (S3, docs/AUTH_INTEGRATION.md).
//
// Every Supabase session operation in this app runs on the server: sign-in,
// registration, sign-out and password recovery are Server Actions, sessions are
// verified in features/auth/session.ts, and proxy.ts refreshes them. No code
// reads the session in the browser, so the cookies do not need to be readable
// by JavaScript. Making them HttpOnly means an XSS bug cannot read the tokens.
//
// - httpOnly: true    JavaScript cannot read the access or refresh token.
// - secure:           sent over HTTPS only in production builds. Development
//                     (`next dev` on http://localhost) keeps working.
// - sameSite: "lax"   not sent on cross-site subrequests or POSTs (the
//                     @supabase/ssr default, kept explicitly).
// - path: "/"         the @supabase/ssr default, kept explicitly.
//
// @supabase/ssr applies these options to every cookie it sets or clears,
// including each chunk of a large session. Lifetime (maxAge, 400 days) stays
// the library's choice: the session itself is bounded by Supabase (access-token
// expiry and refresh-token settings), not by the cookie.
//
// Consequence: lib/supabase/client.ts (the browser client) cannot see the
// session. Anything that needs the signed-in user must run on the server.

export type SessionCookieOptions = {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: "/";
};

export function sessionCookieOptions(): SessionCookieOptions {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" };
}
