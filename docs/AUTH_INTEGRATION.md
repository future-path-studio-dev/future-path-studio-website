# Supabase authentication integration (Week 4)

Branch `feature/w4-binaya-auth-integration`, based on `develop` at `15b8163`. Builds on the auth UI described in `docs/AUTH_IMPLEMENTATION.md`; the Figma designs and validation rules are unchanged.

**Status:** the authentication foundation (sign-in, registration with email confirmation, logout, forgot and reset password, the confirmation callback, session refresh and route guards) is implemented and unit-tested against a mocked Supabase client. It has **not** been run against the development Supabase project yet. **Admin authorisation is blocked** on PR #17 (see below), so `/admin` currently denies everyone.

## Architecture

```
Browser ── form submit ──▶ Server Action (features/auth/authService.ts)
                             │  re-validates input (features/auth/validation.ts)
                             ▼
                           AuthProvider (features/auth/provider.ts)
                             │  null when Supabase isn't configured → "unavailable"
                             ▼
                           Supabase provider (features/auth/supabaseProvider.ts)
                             │  supabase.auth.* via the per-request server client
                             ▼
                           lib/supabase/server.ts  ── cookies() ──▶ sb-*-auth-token cookies

Every request to /client, /admin, /login, /register, /forgot-password, /reset-password, /auth/*
  └─▶ proxy.ts → lib/supabase/proxy.ts: getClaims() refreshes the session cookies and
      optimistically redirects guests from /client and /admin to /login

Protected page / Server Action / data function
  └─▶ features/auth/session.ts: requireUser() / requireAdmin()
        getUser() (verified with the Auth server) + email_confirmed_at check
        role from features/auth/roles.ts (BLOCKED → always "client")
```

### Security decisions

- **The proxy is not the security boundary.** It only refreshes cookies and redirects early. Each protected page calls `requireUser()` or `requireAdmin()` inside a `<Suspense>` boundary, and each protected Server Action or data function must call them again. Layouts don't perform checks.
- **Session verification.** The proxy uses `getClaims()`, which checks the JWT signature and expiry and refreshes the token. The DAL uses `getUser()`, which asks the Auth server every time, so revoked sessions and deleted users are rejected and `email_confirmed_at` is available. `getSession()` isn't used for any decision.
- **Unconfirmed accounts are never authenticated.**
  - Sign-in maps `email_not_confirmed` to a "confirm your email" notice.
  - If Supabase ever returns a session for an unconfirmed user, it's signed out immediately.
  - `getCurrentUser()` returns `null` for unconfirmed users.
  - Registration never signs the user in, even when confirmation is disabled.
- **No account enumeration.**
  - Registration shows the same "Check your email" result whether or not the address already exists (Supabase returns an obfuscated user).
  - Forgot Password always shows the same neutral confirmation.
- **Roles never come from `user_metadata`** (user-editable) or from the client. `app_metadata` is also ignored until the team decides the role source.
- **Fail closed.** With missing or invalid Supabase config, the forms report "Account access is not available yet." and `/client` and `/admin` redirect to `/login`. If the Auth server can't be reached, the user is treated as signed out.
- **Open redirects.** `/auth/confirm` only accepts `next` values matching `/client…`, `/admin…` or `/reset-password` (`features/auth/redirects.ts`). Email links use `NEXT_PUBLIC_SITE_URL` and never the request `Host` header.
- **Password reset ends every session.** `updateUser({ password })` is followed by `signOut({ scope: "global" })`.
- **Caching.**
  - Auth responses and redirects send `Cache-Control: private, no-store`.
  - The proxy forwards the cache headers that `@supabase/ssr` supplies when it writes cookies.
  - Session reads are never put in `use cache`.
- **Cache Components.** `createSupabaseServerClient()` always reads `cookies()` first, so protected content is rendered per request and never prerendered at build time. `/client`, `/admin` and `/reset-password` build as partial prerenders: a static shell, with the session-dependent part streamed in.

## Files

**New**

| File | Purpose |
| --- | --- |
| `proxy.ts` | Next 16 Proxy entry point and matcher |
| `lib/supabase/config.ts` | Reads and validates `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `NEXT_PUBLIC_SITE_URL` |
| `lib/supabase/server.ts` | Per-request server client (cookies via `next/headers`) |
| `lib/supabase/client.ts` | Browser client (not used for authorisation) |
| `lib/supabase/proxy.ts` | `updateSession()` for session refresh and the optimistic guard |
| `features/auth/supabaseProvider.ts` | Supabase implementation of `AuthProvider` |
| `features/auth/session.ts` | DAL: `getCurrentUser`, `requireUser`, `requireAdmin` |
| `features/auth/roles.ts` | Role resolution (**blocked**, always `client`) |
| `features/auth/redirects.ts` | `safeNext()` allow-list |
| `app/(auth)/auth/confirm/route.ts` | Email confirmation and recovery link handler (`token_hash` and PKCE `code`) |
| `app/(auth)/auth/error/page.tsx` | Page for invalid or expired links |
| `app/(auth)/reset-password/page.tsx` | Reset Password page (checks the recovery session) |
| `app/client/{layout,page}.tsx` | Placeholder protected client portal with Log out |
| `app/admin/{layout,page}.tsx` | Placeholder admin area (`requireAdmin`) |
| `components/auth/ResetPasswordForm.tsx`, `AuthLinkProblem.tsx`, `SignOutButton.tsx` | New auth UI states (not in Figma; built from the existing auth components) |
| `components/portal/PortalShell.tsx` | Placeholder portal layout |
| `tests/unit/auth/*.test.ts`, `tests/unit/support/*` | Vitest suites and a fake Supabase client |
| `tests/e2e/auth.spec.ts` | Playwright tests for the no-database flows |

**Modified**

- `features/auth/provider.ts`, `authService.ts`, `types.ts`, `validation.ts`, `content.ts`
- `components/auth/LoginForm.tsx`, `RegisterForm.tsx`, `useAuthForm.ts`
- `.env.example`, `vitest.config.ts`, `package.json`, `package-lock.json`
- `app/client/.gitkeep` and `app/admin/.gitkeep` are removed

**Dependencies added:** `@supabase/supabase-js` ^2.120.0, `@supabase/ssr` ^0.12.7, `server-only`.

## UI states added (not in Figma)

| Where | State |
| --- | --- |
| Login | "Please confirm your email address." (info notice) when the credentials are right but the email is unconfirmed |
| Login success | "Continue" now goes to `/client` (was `/`) |
| Register | "Check your email" card (AuthSuccess style) when confirmation is required. The Figma "Registration complete" card is still used when the dashboard has confirmation disabled. |
| Reset Password | Form (New password and Confirm, with the Register rules), "Password updated" card, "Reset link expired" state |
| `/auth/error` | "Link invalid or expired" |
| `/client`, `/admin` | Placeholder cards with Log out, until portal designs exist |

## Blocked by PR #17 (database schema and RLS)

1. **Admin role resolution.** `features/auth/roles.ts` returns `client` for everyone. PR #17 adds `public.profiles.role`, but no RLS exists yet, so any user could set their own role to `admin`. The admin guard can only read `profiles.role` once:
   - RLS is enabled on `profiles`
   - users can select only their own row
   - users **cannot update `role`**, enforced by a column privilege or trigger (for example, revoke `UPDATE` on `profiles` from `authenticated`, then grant `UPDATE (first_name, last_name, organisation)`)
   - profile rows are created server-side (for example, a `security definer` trigger on `auth.users` insert) with `role = 'client'`, never copied from `raw_user_meta_data`
   - admins are assigned only by a privileged operator

   This answers item 1 of the RLS proposal's open questions. These are suggestions for Prokash's migration; no migration is included here.
2. **Profile creation on sign-up.** First and last names are sent as `user_metadata` and are display-only. Copying them into `profiles` needs the trigger above.
3. **Client portal data** (enquiries, consultation requests, saved resources). It needs the PR #17 tables and their RLS. Each data function must call `requireUser()` and query through the user's own session so RLS applies.
4. **Admin data and actions.** Each one must call `requireAdmin()` first, and RLS must enforce admin access independently.

## Supabase dashboard settings for real testing (development project only)

In **future-path-studio-dev**, never production:

1. **Authentication → Sign In / Providers → Email:**
   - enabled
   - **Confirm email: ON**
   - "Secure password change" recommended ON
2. **Authentication → URL Configuration:**
   - Site URL: `http://localhost:3000` for local testing, or the dev preview URL
   - Redirect URLs: `http://localhost:3000/auth/confirm`, `http://localhost:3000/auth/confirm?*`, plus the Vercel preview pattern for this project, e.g. `https://*-future-path-studio-dev.vercel.app/auth/confirm**`
3. **Authentication → Email Templates** (recommended, so links work in any browser). Replace the link in:
   - **Confirm signup:** `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/client`
   - **Reset Password:** `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password`

   With the default templates the PKCE `code` flow still works, but only in the browser that requested the link.
4. **Authentication → Rate Limits / Attack Protection:** keep the defaults. Consider CAPTCHA (Turnstile) for sign-up and reset; it would need a widget added to the forms.
5. **Project Settings → API Keys:** copy the **publishable** key (`sb_publishable_…`) and the project URL into `.env.local`. Don't use the secret or service-role key.
6. **Email delivery:** the built-in SMTP is rate-limited to a few emails per hour, which is enough for a quick test. Configure custom SMTP before wider testing.

`.env.local` (not committed):

```
NEXT_PUBLIC_SUPABASE_URL=https://<dev-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

## Not finished

- **"Remember me"** is accepted but has no effect yet. Supabase session cookies are persistent. Making the box control session-only cookies needs a preference cookie that the proxy honours on refresh.
- **Resend confirmation email** isn't built. Users who lose the email have to contact support or register again.
- **Continue with Google** is still out of scope (Figma note `228:198`).
- **Post-login return URL.** Guests sent to `/login` from a deep portal link land on `/client` after signing in, not on the original page.
- **Navbar** doesn't reflect the signed-in state; it still shows "Login".
- **Real-project verification.** The flows haven't been tested against the dev Supabase project; see the dashboard settings above.
- **Portal designs:** `/client` and `/admin` are placeholders.
