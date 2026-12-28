# Supabase authentication integration (Week 4)

Branch `feature/w4-binaya-auth-integration`, based on `develop` at `15b8163`. Builds on the auth UI described in `docs/AUTH_IMPLEMENTATION.md`. The Figma designs and validation rules are unchanged except that "Remember me" is hidden (see [UI states](#ui-states-added-or-changed-not-in-figma)).

**Status:** the authentication foundation is implemented and unit-tested against a mocked Supabase client:

- sign-in, and registration with email confirmation
- logout
- forgot and reset password
- the email confirmation step
- session refresh and route guards

It has **not** been run against the development Supabase project yet. Before real email testing, complete the [required setup](#required-supabase-setup-before-real-authentication-testing). **Admin authorisation** is database-backed through `public.is_admin()` ([S5](#administrator-authorisation-s5)). It is implemented and unit-tested, the hosted database prerequisites were verified read-only, and the hosted promotion and demotion test with a real account passed on `future-path-studio-dev` on 14 December 2026. It was merged into `develop` through PR #36. Production security hardening (W5-B3: HttpOnly cookies, safe logging, headers, and the S1 and S2 designs) is in [SECURITY_HARDENING.md](SECURITY_HARDENING.md).

## Architecture

```
Browser ── form submit ──▶ Server Action (features/auth/authService.ts)
                             │  re-validates input (features/auth/validation.ts, emailLinks.ts)
                             ▼
                           AuthProvider (features/auth/provider.ts)
                             │  null when Supabase isn't configured → "unavailable"
                             ▼
                           Supabase provider (features/auth/supabaseProvider.ts)
                             ├─ cookie client (lib/supabase/server.ts): sign-in, sign-up, reset request, sign-out
                             └─ isolated client (no cookies): verifies emailed one-time links

Every request to /client, /admin, /login, /register, /forgot-password, /reset-password, /auth/*
  └─▶ proxy.ts → lib/supabase/proxy.ts: getClaims() refreshes the session cookies and
      optimistically redirects guests from /client and /admin to /login.
      /auth/confirm and /reset-password also get Referrer-Policy: no-referrer.

Protected page / Server Action / data function
  └─▶ features/auth/session.ts: requireUser() / requireAdmin()
        getUser() (verified with the Auth server) + email_confirmed_at check
        role from features/auth/roles.ts: supabase.rpc("is_admin") on the same client
        ("admin" only when it returns exactly true; anything else → "client")
```

### Email links

| Email (Supabase template) | Link (must be exactly this) | Opening it (GET) | Pressing the button (POST, Server Action) |
| --- | --- | --- | --- |
| Confirm signup | `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email` | Shows "Confirm your email". Nothing is verified. | `verifyOtp(type: "email")` with the isolated client, then the resulting session is revoked → `/auth/confirmed` → user logs in |
| Reset Password | `{{ .SiteURL }}/reset-password?token_hash={{ .TokenHash }}&type=recovery` | Shows the new-password form, with the token in a hidden field. Nothing is verified. | `verifyOtp(type: "recovery")`, `updateUser({ password })` and `signOut({ scope: "global" })` (retried once), all in one request with the isolated client |

- Each page accepts only its own `type`.
  - `signup`, `magiclink`, `invite`, `email_change`, the other type and anything unknown are rejected before Supabase is called.
  - The token must match `^[A-Za-z0-9_-]{16,512}$`.
- There is no `next`, `redirect_to` or `code` parameter. Destinations after confirmation or reset are fixed in code.
- The PKCE `?code=` flow (Supabase's default templates) is **not supported**. With the default templates, links point at Supabase's own `/verify` endpoint, which uses up the token as soon as anything opens the link, including mail scanners.

### Security decisions

- **The proxy is not the security boundary.** It only refreshes cookies and redirects early. Each protected page calls `requireUser()` or `requireAdmin()` inside `<Suspense>`, and each protected Server Action or data function must call them again. Layouts don't perform checks.
- **Session verification.** The proxy uses `getClaims()`, which checks the JWT signature and expiry and refreshes the token. The DAL uses `getUser()`, which asks the Auth server every time and exposes `email_confirmed_at`. `getSession()` isn't used for any decision.
- **Unconfirmed accounts are never authenticated.** Sign-in returns a "confirm your email" notice. A session returned for an unconfirmed user is signed out immediately. The DAL rejects unconfirmed users. Registration never signs the user in.
- **Password reset needs the emailed token, verified in the same request as the change.** Being signed in is never enough, and no recovery session exists between opening the link and submitting the form. This doesn't depend on "Secure password change" or on JWT `amr` values.
  - If Supabase answers `reauthentication_needed`, the change is refused and the user must request a new link. The app never falls back to anything weaker.
  - If the new password is rejected after the token was verified, the recovery session is revoked and a new link is required.
  - After a successful change, `signOut({ scope: "global" })` revokes the **refresh tokens** of every session for the account. **Access tokens already issued stay valid until they expire** (the project's JWT expiry, 1 hour by default), so this is not an instant sign-out everywhere. Pages protected by `getUser()` ask the Auth server on every request. In an earlier manual observation during Week 4 password recovery testing on the dev project, a signed-in Incognito browser session was redirected to `/login` after the password was reset in the normal browser (S6). It was not repeated during the W5-B1 administrator work. It concerns the app's routes only: it does not prove that every database access token issued before the reset stopped working at once. Direct database calls made with such a token remain possible until it expires.
  - A failed global sign-out is retried once. If it still fails, the recovery session is revoked locally and the user sees "Password updated, but we couldn't sign out your other devices automatically", never a plain success.
- **Email scanners can't use up tokens.** Opening a link only renders a page; verification needs a user-initiated POST. Next.js checks the Origin header on Server Actions.
- **Per-request isolation of the link client.** `createIsolatedSupabaseClient()` builds a new `supabase-js` client on every call, with `persistSession: false` (in-memory storage owned by that instance), `autoRefreshToken: false` (no background timers) and `detectSessionInUrl: false`. No session or token is held at module level; `next/headers` cookies are never read or written. Tests against the real library cover:
  - a separate client per call
  - no cross-client or concurrent session mixing
  - no refresh calls
  - local sign-out clearing the in-memory session
  - a failed global sign-out keeping the session, which is why the provider checks the result
- **No account injection or switching.**
  - Links are verified with a cookie-less client, so verifying a link never signs the visitor in and never replaces a session they already have.
  - A confirmation link someone else sends you can't log you into their account. You still have to log in with that account's password.
  - Confirmation revokes only the temporary session the verification created (`scope: "local"`). It does not sign the account out anywhere else.
  - A reset link only changes the password of the account it was issued for.
- **Tokens are never logged or sent to other sites.** Every failure is logged through `errorSummary()` (`lib/errorSummary.ts`) as error name, code and status only; `tests/unit/security/safeLogging.test.ts` asserts this for every auth log site (W5-B3). Checked against a production build, the token pages:
  - send `Referrer-Policy: no-referrer` plus a referrer meta tag
  - send `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate`
  - reference no external origins

  The token appears only in that same-origin HTML (the hidden field and the page payload) and is never prerendered. It stays in the browser history like any emailed link; it's single-use and expires.
- **No account enumeration.** Registration shows the same "Check your email" result whether or not the address exists, and Forgot Password always shows the same neutral confirmation. This holds only while email confirmation is on: with it off, Supabase reports `email_in_use` and Register says so ([SECURITY_HARDENING.md](SECURITY_HARDENING.md) F7).
- **HttpOnly session cookies** (S3, W5-B3). The server client and the proxy set `httpOnly`, `sameSite: "lax"`, `path: "/"`, and `secure` in production builds, so page JavaScript cannot read the tokens. The browser client therefore never sees the session.
- **Roles come only from the database.** The admin role is read through `public.is_admin()` with the verified user's own session ([S5](#administrator-authorisation-s5)). `user_metadata` (user-editable), `app_metadata`, JWT claims and anything the browser sends are never used for roles.
- **Fail closed.** With missing or invalid Supabase config, forms report "Account access is not available yet." and `/client` and `/admin` redirect to `/login`. If the Auth server can't be reached, the user is treated as signed out.
- **Cache Components.** `createSupabaseServerClient()` always reads `cookies()` first, so protected content is never prerendered at build time. `getCurrentUser()` also awaits `connection()` first: with `partialPrefetching`, the App Shell prefetch prerender resolves `cookies()`, and the Supabase SDK's session expiry check (`Date.now()`) would then run inside a prerender, which Cache Components rejects. Session verification therefore only ever runs for a real request.

## Required Supabase setup before real authentication testing

Do **all** of the following in the **development** project (`future-path-studio-dev`) before testing with real emails. Skipping step 3 breaks the flows: the default templates aren't supported.

1. **Authentication → Sign In / Providers → Email:**
   - Email provider enabled
   - **Confirm email: ON**
   - Minimum password length 8 or less, with no stricter character rules, so Supabase's rules match the app's. Otherwise users can use up a reset link on a password the app accepted but Supabase rejects.
2. **Authentication → URL Configuration:**
   - **Site URL:** the exact origin you're testing, e.g. `http://localhost:3000`. Every email link is built from this value.
   - **Redirect URLs:** leave **empty**. The app never sends a redirect URL, so none needs to be allowed. If one is ever needed, add only exact URLs (scheme, host, port and path, with no `*` or `**`). Never add a wildcard that matches hosts other people can register, such as `*.vercel.app` or `*-something.vercel.app`.
3. **Authentication → Email Templates.** Required. Replace the link in each template exactly as shown in [Email links](#email-links):
   - **Confirm signup** → `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email`
   - **Reset Password** → `{{ .SiteURL }}/reset-password?token_hash={{ .TokenHash }}&type=recovery`

   Don't use `{{ .ConfirmationURL }}` or `{{ .RedirectTo }}` in any template. Those can carry a `redirect_to` chosen by whoever called the Auth API.
4. **Project Settings → API Keys:** put the **publishable** key (`sb_publishable_…`) and the project URL in `.env.local`. Never use the secret or service-role key.
5. **Email delivery:** the built-in SMTP is limited to a few emails per hour, enough for a smoke test. Configure custom SMTP before wider testing.

`.env.local` (never committed):

```
NEXT_PUBLIC_SUPABASE_URL=https://<dev-project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

### What can be configured now, and what needs PR #17

| Setting | Needs PR #17? |
| --- | --- |
| Email provider, **Confirm email ON**, password policy (min ≤ 8) | No |
| Site URL (`http://localhost:3000`), Redirect URLs (empty) | No |
| Email templates: Confirm signup, Reset Password | No |
| Publishable key in `.env.local` | No |
| Custom SMTP (optional for a smoke test) | No |
| CAPTCHA / Attack Protection (S1) | No database dependency, but the app needs a widget first. Leave **off** until then, or sign-up and reset will fail. |
| `profiles` row created on sign-up, `profiles.role`, RLS policies | Done: PR #17's migration `20261127000000` is applied to the dev project. Don't create or change tables, triggers or policies by hand in the dashboard. |
| Admin users | Only through the [manual provisioning procedure](#manual-administrator-provisioning). |
| Custom Access Token hook for roles | Not used. Don't enable it. |

None of the five flows below reads or writes application tables. A newly registered user is always a client, so `/admin` redirects them to `/client`; the administrator checks are in [Hosted administrator test](#hosted-administrator-test).

### Real development-project test checklist

One run of each flow. Use a mailbox you control. Stop and report at the first unexpected result. Don't change any setting beyond the [required setup](#required-supabase-setup-before-real-authentication-testing).

**Before starting**

- [ ] The project is `future-path-studio-dev` (check the project ref in the URL); it is **not** production.
- [ ] Setup steps 1–4 are applied, and both templates match exactly.
- [ ] `.env.local` holds the dev URL and **publishable** key only; `git status` shows it untracked or ignored.
- [ ] Run `npm run dev` in this worktree and open `http://localhost:3000`.

**1. Registration**

- [ ] On `/register`, register with a new address and a password of 8 or more characters, then tick Terms. **Expect** "Check your email".
- [ ] Dashboard → Authentication → Users: the user exists with **Email not confirmed**.
- [ ] Try `/login` with that account. **Expect** "Please confirm your email address." and no session (`/client` still redirects to `/login`).

**2. Confirmation**

- [ ] The email link has the form `http://localhost:3000/auth/confirm?token_hash=…&type=email`. If it points at `supabase.co/auth/v1/verify`, the template is wrong; stop.
- [ ] Open the link. **Expect** "Confirm your email" with a button. In the dashboard the user is **still unconfirmed** (opening the link didn't use the token).
- [ ] Press **Confirm Email**. **Expect** "Email confirmed", and the user shows as confirmed in the dashboard.
- [ ] Visit `/client`. **Expect** a redirect to `/login` (confirmation doesn't sign you in).
- [ ] Open the same link again and press the button. **Expect** "Link invalid or expired".

**3. Login**

- [ ] On `/login`, enter a wrong password. **Expect** "Incorrect email or password."
- [ ] Enter the correct password. **Expect** "Login successful."; Continue shows `/client` with your email address.
- [ ] Visit `/admin`. **Expect** a redirect to `/client` (a new account is always a client).
- [ ] DevTools → Application → Cookies: `sb-<ref>-auth-token` cookies exist. Note that they are not HttpOnly (S3).

**4. Password reset**

- [ ] While still signed in, open `/reset-password` directly. **Expect** "Reset link required" and no form.
- [ ] Sign out. On `/forgot-password`, request a link for the account. **Expect** "Check your email". Also request one for an unknown address and check the page looks identical.
- [ ] The email link has the form `http://localhost:3000/reset-password?token_hash=…&type=recovery`.
- [ ] Open it. **Expect** the new-password form. Leave it for a moment and confirm nothing has happened yet: the old password still works in a private window.
- [ ] Submit a new password. **Expect** "Password updated" (not the "couldn't sign out" variant). The old password now fails and the new one works.
- [ ] Open the same reset link again and submit. **Expect** "Reset link required".
- [ ] **Sessions:** before resetting, sign in on a second browser. After the reset, wait for the access token to expire (1 hour by default), or note what happens immediately on `/client`. That browser must end up signed out. Record whether `/client` rejected it at once (this answers S6).

**5. Logout**

- [ ] Sign in, then press **Log out** on `/client`. **Expect** a redirect to `/login`, the `sb-…` cookies gone, and `/client` redirecting to `/login`.
- [ ] Browser Back to `/client`. The browser may show a copy from its history cache. **Expect** a reload, or any navigation, to redirect to `/login`. Note what you saw.

**Afterwards**

- [ ] Delete the test user in the dashboard if it's no longer needed.
- [ ] Record the results, including the S6 observations, in the PR.

### Testing on a Vercel preview

The Vercel domain and team slug aren't decided in this repository, so none are listed here. For a preview test:

- set the dev project's **Site URL** to that exact preview origin (for example `https://<exact-preview-host>`) for the test, and set it back afterwards
- set the two `NEXT_PUBLIC_SUPABASE_*` variables for the **Preview** environment in Vercel, using **development** project values only

Only one Site URL is active at a time, so coordinate with the team before changing it.

### Development vs production

| | Development (`future-path-studio-dev`) | Production (not configured) |
| --- | --- | --- |
| Supabase project | Dev project only | A separate production project, configured in a later, approved task |
| Site URL | `http://localhost:3000` or one exact preview origin | The final production domain, once decided |
| Redirect URLs | Empty | Empty, or exact production URLs only |
| Email templates | The two templates above | The same templates, re-applied in the production project |
| Env vars | `.env.local` and Vercel **Preview** | Vercel **Production** only, set by the project owner |
| SMTP | Built-in (smoke tests only) | Custom SMTP required |

This branch doesn't touch production. Never put development keys in the Vercel Production environment, and never use production keys locally.

### Preventing redirects to attacker-controlled domains

- Email links use `{{ .SiteURL }}` only. If anyone calls the Auth API directly with their own `redirect_to`, the emailed link still points at our Site URL.
- The Redirect URLs allow-list stays empty, or holds exact URLs only, with no wildcards.
- The app sends no `emailRedirectTo` or `redirectTo` (unit tests assert this) and reads no redirect parameter from links or forms (unit tests assert that `next` and `redirect_to` are ignored).
- After confirmation and reset, destinations are fixed in code (`/auth/confirmed` and the success card's `/login` link). The proxy's login redirect drops the query string.
- **Reviewer check:** `grep -rnE "redirectTo[^L]|emailRedirectTo|redirect_to|get\(\"next\"\)" features app lib --include='*.ts' --include='*.tsx'` should print nothing.

## Files

**Added**

| File | Purpose |
| --- | --- |
| `proxy.ts` | Next 16 Proxy entry point, matcher, `Referrer-Policy` for token pages |
| `lib/supabase/config.ts` | Reads and validates the Supabase URL and publishable key |
| `lib/supabase/server.ts` | Per-request cookie client and isolated (cookie-less) client |
| `lib/supabase/client.ts` | Browser client (not used for authorisation) |
| `lib/supabase/proxy.ts` | `updateSession()` for session refresh and the optimistic guard |
| `features/auth/supabaseProvider.ts` | Supabase implementation of `AuthProvider` |
| `features/auth/emailLinks.ts` | Allowed link types and token parsing |
| `features/auth/session.ts` | DAL: `getCurrentUser`, `requireUser`, `requireAdmin` |
| `features/auth/roles.ts` | Role resolution through `public.is_admin()` (S5) |
| `app/(auth)/auth/confirm/page.tsx` | User-initiated email confirmation |
| `app/(auth)/auth/confirmed/page.tsx` | "Email confirmed" card |
| `app/(auth)/reset-password/page.tsx` | Reset Password (token-gated form) |
| `app/client/{layout,page}.tsx` | Placeholder protected client portal with Log out |
| `app/admin/{layout,page}.tsx` | Placeholder admin area (`requireAdmin`) |
| `components/auth/ResetPasswordForm.tsx`, `ConfirmEmailForm.tsx`, `AuthLinkProblem.tsx`, `SignOutButton.tsx` | New auth states built from the existing auth components |
| `components/auth/EmailLinkGates.tsx` | What opening a link renders (parsing only, never calls Supabase) |
| `components/portal/PortalShell.tsx` | Placeholder portal layout |
| `tests/unit/auth/*.test.ts`, `tests/unit/support/*` | Vitest suites and a fake Supabase client |
| `tests/e2e/auth.spec.ts` | Playwright tests for the no-database flows |

**Modified**

- `features/auth/provider.ts`, `authService.ts`, `types.ts`, `validation.ts`, `content.ts`
- `components/auth/LoginForm.tsx`, `RegisterForm.tsx`, `useAuthForm.ts`
- `.env.example`, `vitest.config.ts`, `package.json`, `package-lock.json`, `docs/AUTH_IMPLEMENTATION.md`

**Dependencies added:** `@supabase/supabase-js` ^2.120.0, `@supabase/ssr` ^0.12.7, `server-only`.

## UI states added or changed (not in Figma)

| Where | State |
| --- | --- |
| Login | **"Remember me" is hidden.** Supabase sessions are persistent regardless, so the checkbox would mislead people on shared devices. "Forgot password?" stays right-aligned in the same row; nothing else on the card changes. Restore it when it actually controls the session lifetime. |
| Login | "Please confirm your email address." (info notice) for correct credentials with an unconfirmed email |
| Login success | "Continue" goes to `/client` (was `/`) |
| Register | "Check your email" card when confirmation is required. The Figma "Registration complete" card is used when the dashboard has confirmation off. |
| `/auth/confirm` | "Confirm your email" with a **Confirm Email** button, or "Link invalid or expired" |
| `/auth/confirmed` | "Email confirmed" with Continue to Login |
| `/reset-password` | New-password form, "Password updated" (other devices may take up to an hour to sign out), "Password updated, but we couldn't sign out your other devices automatically", "Reset link required", "Password not accepted" (new link needed) |
| `/client`, `/admin` | Placeholder cards with Log out, until portal designs exist |

## Tracked security requirements

Open items must be resolved before production. None of them blocks development testing. Status as of 21 December 2026 (W5-B3); details in [SECURITY_HARDENING.md](SECURITY_HARDENING.md).

| # | Requirement | Owner / decision needed |
| --- | --- | --- |
| S1 | **CAPTCHA or equivalent abuse protection** (e.g. Cloudflare Turnstile through Supabase Attack Protection) on Login, Register and Forgot Password. Needs a widget in the forms and the token passed to `signInWithPassword`, `signUp` and `resetPasswordForEmail`. | **Open.** Recommendation: Turnstile via Supabase Attack Protection ([SECURITY_HARDENING.md §3](SECURITY_HARDENING.md#s1-captcha-recommendation-only-nothing-activated)). Team/client: approve provider and account |
| S2 | **Rate limiting suited to server-side Supabase calls.** All auth requests reach Supabase from the server, so Supabase's per-IP limits see the server's IPs, not users'. That can let one attacker rate-limit everyone, or weaken brute-force limits. Options: CAPTCHA (S1), an app-level per-IP and per-email limiter in the Server Actions (needs a shared store such as Vercel KV or Upstash), and reviewing Supabase's rate-limit settings. | **Open.** Design contract in [SECURITY_HARDENING.md §3](SECURITY_HARDENING.md#s2-distributed-rate-limiting-design-contract-only). Team/client: approve store, account and limits |
| S3 | **JavaScript-readable session cookies.** `@supabase/ssr` sets `httpOnly: false` so the browser client can read the session, which means any XSS could steal tokens. All auth here is server-side, so `httpOnly: true` and `secure: true` could be set through `cookieOptions` on the server and proxy clients, but then the browser client can't use the session. | **Implemented in W5-B3** (`lib/supabase/cookies.ts`): no code uses a client-side session. Remaining: confirm flags once on a Vercel preview |
| S4 | **Node 22 compatibility.** CI uses Node 22. | **Resolved locally.** `npm ci` and the full check sequence pass on Node 22.24.0 (21 December 2026). CI runs Node 22 on every PR |
| S5 | **Database-backed admin roles.** **Implemented, verified on hosted dev, merged into `develop` (PR #36).** `resolveRole()` calls `public.is_admin()` with the verified user's session. On 14 December 2026 the 14 read-only database checks passed, and the [hosted administrator test](#hosted-administrator-test) passed: promotion granted `/admin`, and demotion revoked it on the next request without signing the user out. See [Administrator authorisation (S5)](#administrator-authorisation-s5) for results and remaining limitations. | **Done** |
| S6 | **Real-project verification:** that `verifyOtp` accepts the PKCE-prefixed `{{ .TokenHash }}` for both templates in the dev project, and how quickly a session revoked by a password reset is rejected by `getUser()`, given that access tokens stay valid until they expire. **Earlier manual observation (Week 4, not repeated during W5-B1):** after the password was reset in the normal browser, a signed-in Incognito browser session was redirected to `/login`. This does not prove that all previously issued database access tokens are invalidated at once; direct database calls with an unexpired token are still assumed possible until it expires. Use the [checklist](#real-development-project-test-checklist) for the remaining items. | First real test |

## Administrator authorisation (S5)

**Status: implemented, verified on hosted dev, and merged into `develop` (PR #36).** The unit tests, the 14 read-only hosted database checks and the [hosted administrator test](#hosted-administrator-test) (14 December 2026) all pass. The [limitations](#remaining-test-limitations) below were not covered.

### Architecture

```
getCurrentUser()  (features/auth/session.ts, React cache(): once per request)
  1. await connection()                      no prerender ever reaches the session
  2. createSupabaseServerClient()            the request's cookie client (publishable key)
  3. supabase.auth.getUser()                 verified with the Auth server; null → guest
  4. email_confirmed_at required             unconfirmed → guest
  5. resolveRole(supabase)                   features/auth/roles.ts, same client
       supabase.rpc("is_admin")              POST /rest/v1/rpc/is_admin with the user's access token
       → "admin" only if there is no error and data === true; otherwise "client"
requireAdmin()  guest → /login, client → /client
```

- **One source of truth.** `public.is_admin()` is the function every admin RLS policy already uses, so the app's admin decision and the database's always agree. The function reads `profiles.role` for `auth.uid()`, the user named by the request's access token. It takes no arguments and can only report on the caller's own account.
- **Same client, user's own session.** The role check reuses the client that verified the user. No second client is created, and no secret or service-role key is used anywhere.
- **Least privilege.** `false`, `null`, any other value (`"true"`, `1`, `[true]`, …), an error response or a thrown exception all resolve to `client`. A failed role check never signs the user out: they keep client access, and `/admin` redirects them to `/client`. Only the error code is logged.
- **Never consulted:** `user_metadata`, `app_metadata`, JWT claims, cookies other than the session, and anything sent by the browser.
- **No cross-request caching.** `getCurrentUser()` is memoised with React `cache()` for a single request only. Every request verifies the session and asks the database again.
- **Defence in depth is unchanged.** The proxy redirect is only an optimisation. Every admin page, Server Action and data function must call `requireAdmin()` itself, and RLS enforces admin access independently through the same `is_admin()`.

### Verified database prerequisites

Checked on `future-path-studio-dev` on 14 December 2026, with read-only catalog queries (`supabase db query --read-only --remote=<dev ref>`, Supabase CLI 3.5.0) and `supabase/verification/privilege_snapshot.sql`. No table rows or personal data were read, and nothing was written.

| # | Check | Result |
| --- | --- | --- |
| 1 | Migration history | `20261127000000` only |
| 2 | RLS on the six public tables | enabled on all six |
| 3 | Policies | 21, and names, commands, roles and expressions match the migration (three expressions differ only in Postgres's canonical form) |
| 4 | `public.is_admin()` | exists once, no arguments, returns `boolean`, `STABLE`, language `sql` |
| 5 | Security | `SECURITY DEFINER`, owner `postgres` |
| 6 | `search_path` | fixed to `""` |
| 7 | Body | `EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.role = 'admin')` |
| 8 | `authenticated` | EXECUTE |
| 9 | `anon`, `PUBLIC` | no EXECUTE (ACL is `postgres` and `authenticated` only) |
| 10 | Other execution grants | none: no other public function is executable by `anon` or `authenticated`; neither role is a member of any other role; `service_role` has no EXECUTE |
| 11 | `profiles` updates by `authenticated` | only `first_name`, `last_name`, `organisation`; no UPDATE on `role`, `id` or `email`, and no INSERT; `anon` has none |
| 12 | `profiles_protect_columns` | enabled (`BEFORE UPDATE`, blocks `id`, `role` and `email` changes by `anon` and `authenticated`) |
| 13 | `on_auth_user_created` → `handle_new_auth_user()` | enabled; `SECURITY DEFINER`, `search_path ""`; inserts `role = 'client'` and ignores any role in metadata. `profiles.role` is `NOT NULL DEFAULT 'client'` with `CHECK (role IN ('client','admin'))` |
| 14 | Admin policies | every admin read and write policy on `profiles`, `services`, `resources`, `enquiries` and `consultation_requests` uses `(SELECT is_admin())` |

If any of these changes in a later migration, re-run the checks before relying on admin access.

### Manual administrator provisioning

Admins are assigned only by a privileged operator. The app has no promotion path, and none should be added.

1. The person registers through the website and confirms their email (their profile is created as `client`).
2. Confirm the project is `future-path-studio-dev` (check the ref in the dashboard URL). For production, this needs separate approval.
3. In **Authentication → Users**, copy the user's ID.
4. In the **SQL Editor** (runs as `postgres`; the protection trigger only restricts `anon` and `authenticated`):

   ```sql
   UPDATE public.profiles SET role = 'admin' WHERE id = '<user id>';
   -- Expect: UPDATE 1. Anything else: stop.
   SELECT role FROM public.profiles WHERE id = '<user id>';
   ```

5. Record who was promoted, by whom and when (not in the repository).

Use the SQL Editor with an explicit `WHERE id = …`, so exactly one row changes. Never use the service-role key in the app, and never set roles in `user_metadata` or `app_metadata` (both are ignored).

### Demotion

```sql
UPDATE public.profiles SET role = 'client' WHERE id = '<user id>';
```

The role isn't stored in the JWT or cached between requests, so demotion takes effect on the user's **next request**: `requireAdmin()` redirects them to `/client`, and every admin RLS policy denies their next database query. A request already in progress finishes with the answer it had. Deleting the account removes the profile, so `is_admin()` is false from then on.

### Session and JWT limitations

- Revoking a session (sign-out, password reset) revokes refresh tokens, but **access tokens already issued stay valid until they expire** (JWT expiry, 1 hour by default). Pages use `getUser()`; in an earlier manual observation (Week 4 password recovery testing, not repeated during W5-B1) a signed-in Incognito session was redirected to `/login` after the reset (S6). Direct database calls with that token are still assumed possible until it expires.
- For an administrator, such a token keeps admin RLS access until it expires **unless the account is demoted**. Demotion removes admin access at once, because `is_admin()` is evaluated on every query. Demote first when an admin account may be compromised, then reset the password.
- Banned users have not been tested on hosted dev.

### Hosted administrator test

Run manually on 14 December 2026 against `future-path-studio-dev`, using this branch's development server on an isolated port (`http://localhost:3170`) with `.env.local` holding the dev project URL and publishable key only. One ordinary client account was used. Promotion and demotion followed the [provisioning](#manual-administrator-provisioning) and [demotion](#demotion) procedures in the SQL Editor. No user IDs, emails, passwords or tokens are recorded here.

| # | Step | Result |
| --- | --- | --- |
| 1 | Ordinary client login | PASS |
| 2 | Client denied access to `/admin` (redirected to `/client`) | PASS |
| 3 | Initial database role verified as `client` | PASS |
| 4 | Temporary administrator promotion (`UPDATE 1`) | PASS |
| 5 | Administrator portal access on the next request | PASS |
| 6 | Navigation between the client and admin portals | PASS |
| 7 | Administrator demotion | PASS |
| 8 | Admin access revoked on a subsequent request, without signing in again | PASS |
| 9 | Existing client session preserved after demotion | PASS |
| 10 | Original database role restored to `client` | PASS |
| 11 | Logout returned to the login page | PASS |

The development server log for the session showed no errors: no `Date.now()` or prerendering errors, no hydration errors, no failed `is_admin` calls and no authentication exceptions, and no credentials, tokens or email addresses.

### Verification evidence

| Evidence | Date | Result |
| --- | --- | --- |
| [Verified database prerequisites](#verified-database-prerequisites) (read-only catalog queries) | 14 December 2026 | 14 of 14 |
| Hosted administrator test (above) | 14 December 2026 | 11 of 11 steps |
| Unit tests (`npx vitest run`, Node 22) | 14 December 2026 | 143 of 143 |
| Playwright (`npx playwright test`, desktop and mobile Chrome), run locally in an isolated copy of the branch **without** Supabase environment variables, on an isolated port. These tests cover pages, validation, route guards and the "not configured" behaviour; none exercises real hosted authentication | 14 December 2026 | 78 of 78 |
| Playwright with `.env.local` configured, desktop project only | 14 December 2026 | 35 passed, 4 skipped as expected (the "not configured" assertions skip when Supabase is configured) |
| Negative controls: the role resolution was deliberately weakened in seven separate ways, and the unit tests failed each time; the original files were restored and their checksums confirmed | 14 December 2026 | 7 of 7 caught |
| **Earlier testing:** hosted database read and write verification of migration `20261127000000` ([`docs/hosted-dev-verification.md`](hosted-dev-verification.md)) | 6 December 2026 | 96 of 96 (50 read, 46 write) |

Unit and Playwright results are local runs; GitHub CI has not yet run on this branch. The 96/96 result predates this branch and tested the database migration, not this application code. It is listed because S5 relies on the `is_admin()` function, grants and protection trigger it verified.

### Remaining test limitations

These were **not** covered by the 14 December 2026 hosted test:

- **Separate accounts:** a second, unpromoted account was not used to confirm that promoting one user leaves others as clients. The unit tests cover this; the hosted test does not.
- **Direct privilege-escalation attempts:** no attempt was made on hosted dev to set `profiles.role` through the API or to claim admin through `user_metadata` or `app_metadata`. The read-only checks confirm the grants and trigger that block this, and the unit tests confirm metadata is ignored.
- **Browser Back and refresh** after logout or demotion were not checked.
- **Protected routes after logout:** only the return to the login page was confirmed; `/client` and `/admin` were not both re-checked as a guest afterwards.
- **Banned users, expired sessions and concurrent requests** during a demotion were not tested on hosted dev.
- **Production:** nothing was run against a production project.

Before relying on admin access in a new environment, repeat the database checks and this test there.

### Other database-dependent work (not part of S5)

- **Client portal data:** each data function must call `requireUser()` and query through the user's own session.
- **Admin data and actions:** each must call `requireAdmin()` first; RLS enforces admin access independently.

## Not finished

- **"Remember me" behaviour** is hidden, not implemented (see UI states).
- **Resend confirmation email** isn't built.
- **Continue with Google** is out of scope (Figma note `228:198`).
- **Post-login return URL.** Guests sent to `/login` land on `/client` after signing in, not on the original page.
- **Navbar** doesn't reflect the signed-in state.
- **Real-project verification** (S6).
- **Portal designs:** `/client` and `/admin` are placeholders.
