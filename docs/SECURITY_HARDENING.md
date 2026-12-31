# Production authentication security (W5-B3)

Branch `fix/w5-binaya-production-auth-security`, rebased on `develop` at `c93a6de` (28 December 2026, includes the merged client portal, PR #23). This builds on [AUTH_INTEGRATION.md](AUTH_INTEGRATION.md), which tracks requirements S1–S6.

**Summary.**

- Implemented and tested here:
  - HttpOnly session cookies (S3)
  - safe error logging
  - baseline security headers
- Not implemented, because each needs a team or client decision and an external service:
  - CAPTCHA (S1) and distributed rate limiting (S2). There is an implementation-ready plan in [S1_S2_IMPLEMENTATION_PLAN.md](S1_S2_IMPLEMENTATION_PLAN.md); the code is in PR #52 (`feature/w6-binaya-abuse-protection`), not merged and not active.
- **S3 is verified locally, not in production.** No hosted Supabase project or Vercel deployment has been tested with these changes. §4 separates the evidence by environment.
- Nothing here creates a provider account, turns on Supabase Attack Protection or changes a Supabase project. No control in this document is claimed to be active unless it says so.

## 1. Changes in this branch

| Change | Files | Verified by |
| --- | --- | --- |
| **S3: HttpOnly session cookies.** The server client and the proxy pass `cookieOptions` to `@supabase/ssr`: `httpOnly: true`, `sameSite: "lax"`, `path: "/"`, plus `secure: true` in production builds. | `lib/supabase/cookies.ts` (new), `lib/supabase/server.ts`, `lib/supabase/proxy.ts`, comment in `lib/supabase/client.ts` | `tests/unit/auth/sessionCookies.test.ts`: 7 tests running the real `@supabase/ssr` and `auth-js` with only the network and the Next cookie store faked. A real-browser check (§4). |
| **Safe error logging.** Failures are logged as `name code=… status=…` only. The message, stack, cause and response body are dropped, and each kept field must match a strict pattern. Before this change, sign-in, registration, password-reset request, sign-out, session verification, proxy refresh and contact-enquiry failures logged the whole error object. | `lib/errorSummary.ts` (new), `features/auth/authService.ts`, `features/auth/session.ts`, `lib/supabase/proxy.ts`, `features/enquiries/submitEnquiry.ts` | `tests/unit/security/errorSummary.test.ts` (8), `tests/unit/security/safeLogging.test.ts` (8): every site is fed an error whose message, cause and body contain an email address, a project URL and a JWT, and the log is checked for all three. |
| **Security headers** on every route: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy` (`frame-ancestors 'none'` in PR #50, replaced by the full policy in PR #53: [CONTENT_SECURITY_POLICY.md](CONTENT_SECURITY_POLICY.md)), `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone, geolocation, payment, usb off). The token pages keep the stricter `Referrer-Policy: no-referrer` from `proxy.ts`. | `next.config.ts` | `curl` against `next start` on a production build (§4). |

**Mutation checks.** Each change was undone in turn, and the new tests caught every one:

| Change undone | Tests failing |
| --- | --- |
| `cookieOptions` removed from the server client | 4 |
| `cookieOptions` removed from the proxy | 2 |
| Raw error logged on sign-in | 1 |
| Raw error logged on proxy refresh | 1 |

### What S3 changes for other code

- **The browser client sees no session.** `createSupabaseBrowserClient()` (`lib/supabase/client.ts`) can no longer read the session, so in the browser it always acts as an anonymous visitor. Nothing imports it today. The check covered `develop` and the team branches and PRs available on 21 December 2026: PR #23, PR #34, PR #37, `feature/w5-shahim-admin`, `feature/w5-utsab-client-portal`, `week6-regan` and `feature/w6-shahim-final-testing`.
  - Any future feature that needs the signed-in user, such as saved resources or the client portal, must read it on the server through `requireUser()` or a Server Action.
  - If a client-side Supabase session is ever required, it is a design decision that reverses S3. Raise it with Binaya first.
- **`Secure` depends on the build, not the protocol.** `next dev` (`NODE_ENV=development`) keeps working on `http://localhost`.
  - A production build served over plain HTTP sets `Secure` cookies. Chromium and Firefox accept these on `localhost`; Safari may not.
  - Vercel always serves HTTPS, so preview and production are unaffected.
  - To test a production build locally in Safari, put a local TLS proxy in front of `next start`, or use another browser.
- **Cookie lifetime is unchanged.** `@supabase/ssr` keeps the 400-day `maxAge`. The session is bounded by Supabase's JWT expiry and refresh-token settings, not by the cookie.
- **Existing sessions** that were set before this change keep their old flags until the next refresh or sign-in rewrites them. That happens on the first proxied request after the access token expires (one hour by default).
- **PKCE code-verifier cookies.** `signUp` and `resetPasswordForEmail` on the cookie client also write `sb-…-auth-token-code-verifier` cookies (and `…-flow-…` variants). They are now HttpOnly too.
  - The app verifies email links with `token_hash` and never exchanges a code, so these cookies are unused. They were already written before S3.
  - Removing them (for example `flowType: "implicit"` on the cookie client) is a separate, low-priority change.
- **Pages that read the session must be under the proxy matcher.** Only the proxy and Server Actions can write refreshed cookies.
  - A Server Component outside the matcher that reads the session can rotate the refresh token without saving the new one.
  - Today every session-reading page is under `/client` or `/admin`. Utsab's save button on `/resources/[slug]` (PR #45) calls a Server Action, which can write cookies, so it is safe.
  - Keep this rule when adding signed-in UI to public pages.

## 2. Audit findings

Audited on 21 December 2026 against `develop` at `9d484c3`, and re-reviewed on 28 December 2026 against `develop` at `c93a6de` (client portal merged) plus the open team PRs #39, #40, #41, #45, #46 and #48 (read-only).

| # | Area | Finding | Status |
| --- | --- | --- | --- |
| F1 | Session cookies | `httpOnly: false` (the `@supabase/ssr` default); any XSS could read the tokens. | **Fixed** (S3) |
| F2 | Error logs | Seven sites logged full error objects. Supabase and fetch errors can include request URLs, emails and response bodies. | **Fixed** |
| F3 | Error logs, other owner | `features/consultations/submitConsultation.ts:38` (Utsab) logs the full error object. PR #40 makes the consultation store rethrow raw PostgREST errors into it. A constraint violation's `details` echoes the submitted row (name, email, phone). Seen locally on 28 December 2026: the full `Error` with its stack trace was logged. Not changed here, because it is another member's file. | **Open, must fix before PR #40 goes live**: Utsab changes it to `errorSummary(error)` |
| F4 | Clickjacking and sniffing | No security headers outside the token pages. | **Fixed** (baseline) |
| F5 | Content-Security-Policy | At audit time: no script or style CSP. One was expected to need nonces through the proxy and a review of inline styles and scripts in every page, which affects all members' UI. HSTS is set by Vercel on its own domains; a custom domain needs a decision. | **Implemented in PR #53** (`feature/w6-binaya-csp`, awaiting review; verified locally, hosted check pending): full CSP with `'unsafe-inline'`, because nonces are incompatible with Partial Prerendering; see [CONTENT_SECURITY_POLICY.md](CONTENT_SECURITY_POLICY.md). HSTS still depends on the custom-domain decision |
| F6 | Brute force and abuse | No CAPTCHA. All auth calls come from the server's IPs, so Supabase's per-IP limits see the server, not the user. Supabase IP forwarding would fix that, but only with a secret key, which this app does not use. PR #40 adds unauthenticated public database writes (contact and booking) with no abuse protection. | **Open, launch blocker**: S1 and S2 ([plan](S1_S2_IMPLEMENTATION_PLAN.md)) |
| F7 | Account enumeration | Forgot Password is always neutral. Registration is neutral while email confirmation is on, because Supabase hides existing accounts. **With confirmation off**, Supabase returns `email_in_use` and Register shows "We could not create an account with these details. If you already have an account, try logging in." That reveals that the address exists. | **Open**: keep confirmation on in every hosted project (configuration, §5) |
| F8 | Login timing | Response-time differences between existing and unknown emails are Supabase's behaviour. They are not measurable from this code. | **Accepted**: covered by S1 and S2 |
| F9 | Input bounds | Auth fields are bounded: email ≤ 254, names ≤ 80, password 8–128, token hash 16–512 and pattern-checked. Contact and booking fields have maximum lengths. Server Action bodies are capped at Next's default 1 MB. | **OK** |
| F10 | Open redirects | No redirect or `next` parameter exists. Every destination is a fixed path, and email links are built from `NEXT_PUBLIC_SITE_URL` only (see AUTH_INTEGRATION.md §Preventing redirects). | **OK** |
| F11 | CSRF | Every state change is a Server Action. Next.js checks `Origin` against `Host`, and `serverActions.allowedOrigins` is not widened. Cookies are `SameSite=Lax`. Email links need a user-initiated POST. | **OK** |
| F12 | Client credential exposure | Only `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `NODE_ENV` are read. No service-role or secret key exists anywhere in the code. A scan of the production client bundle found no publishable key either, because the browser client is not imported. | **OK** |
| F13 | Admin operations | No admin mutation exists on `develop`. `/admin-preview` returns 404 outside `next dev`. `requireAdmin()` and RLS `is_admin()` protect `/admin`. | **OK**: future admin actions must call `requireAdmin()` themselves |
| F14 | Privilege caching | Roles are memoised with React `cache()` for a single request only. A demotion takes effect on the next request (S5, verified on hosted dev on 14 December 2026). | **OK** |
| F15 | Proxy not a boundary | Pages call `requireUser()` or `requireAdmin()` inside Suspense, and the proxy only redirects early. A non-admin opening `/admin` receives a streamed redirect to `/client`, and no admin content is rendered (§4). | **OK** |
| F16 | Resource enquiry, guest | `requestResourceEnquiry` has no session check and validates against the static list. A guest's enquiry is rejected by the database (42501) and shows "Something went wrong … not sent" rather than a login prompt. Seen locally with PR #40. Prokash's fix (`62a990d`, branch `feature/w7-prokash-resource-enquiry-security`) is reported in PR #44, but it is not pushed, so it was not reviewed. | **Open**: Prokash pushes it into PR #40 |
| F17 | Admin adapters | PR #39 selects `*` from `enquiries` and `consultation_requests`. The admin is allowed to see every column today, but a future column (for example internal notes or IP data) would be exposed without review. Status updates fail with one generic error for "not found", "invalid" and "database error". | **Open**: Prokash (explicit columns, distinct results) |
| F18 | Hosted email | Hosted dev password recovery returned HTTP 500 (SMTP 550; PR #44, 25 December 2026). The built-in sender allows 2 emails per hour. | **Open, launch blocker**: custom SMTP on a verified domain (dashboard owner) |
| F19 | Unbounded admin reads | PR #41 `listClients()` loads every client profile in a loop with no upper bound. | **Open**: Prokash (bounded pagination, as in PR #39) |

## 3. Recommendations that need a decision

### S1 and S2

See [S1_S2_IMPLEMENTATION_PLAN.md](S1_S2_IMPLEMENTATION_PLAN.md), checked against the providers' documentation on 28 December 2026. It covers:
- accounts, costs and environment variables;
- the exact Server Action integration points;
- token verification and rate-limit keys;
- limits, outage behaviour, tests, deployment order and rollback.

It **replaces** the 21 December outline in this section, which proposed failing open for contact and booking when the store is unavailable. The plan fails closed for every protected action and tells the visitor so. It also accounts for `@upstash/ratelimit` allowing requests on timeout by default.

### Supabase settings to review (configuration, no code)

Do this per project, dev first, by the dashboard owner:

- Auth rate limits (sign-ups, sign-ins, OTP and verify, email sends).
- Email confirmation must stay **on** (F7).
- "Secure password change" and minimum password length must match the app's 8–128 range.
- JWT expiry: one hour or less.
- Refresh-token reuse interval and rotation on.
- Custom SMTP before launch: the built-in sender allows 2 emails per hour, and hosted dev already fails with SMTP 550 (F18).
- Do not enable Supabase IP forwarding: it requires a secret key (F6).

## 4. Verification

Three kinds of evidence, kept separate. **None of it is a hosted test.**

### 4.1 Unit tests (local, Node 22.24.0, Vitest 5.1.2)

- 23 tests for this branch: cookies 7, `errorSummary` 8, safe logging 8.
- The cookie tests run the real `@supabase/ssr` and `auth-js`. Only `fetch` and the Next cookie store are faked.
- Four mutation checks are each caught (§1).

### 4.2 Local browser tests: real PostgREST, fake Auth (28 December 2026)

**Setup:**
- A disposable checkout of `develop` `c93a6de` plus PR #37, the catalogue branch and this branch, built for production (`next build` / `next start`) on `localhost`.
- Supabase replaced by a local gateway:
  - `/rest/v1` goes to **real PostgREST 16.8 and PostgreSQL 17.12**, with this repository's migrations, RLS policies, triggers and grants.
  - `/auth/v1` goes to a **fake Auth server**. It is not GoTrue: it implements only the endpoints this app calls, but issues HS256 JWTs signed with PostgREST's secret for real `auth.users` rows. Signed-in requests are therefore checked by real RLS.
- Synthetic accounts only. Playwright's Chromium.

**Results, 33 of 33 passed:**
- Guest redirects.
- Registration: neutral "Check your email", the profile row created by the real trigger, and no session.
- An unconfirmed login is refused.
- The confirmation link confirms without signing the visitor in; a reused link is refused.
- Login sets session cookies that are **HttpOnly, Secure, SameSite=Lax, Path=/**, with an empty `document.cookie`.
- The PKCE verifier cookies are HttpOnly too.
- The client portal and its four subpages render from the HttpOnly session (server-side reads).
- `is_admin` runs through PostgREST as `authenticated`:
  - a client sent to `/admin` is redirected to `/client`;
  - an admin sees `/admin`;
  - a **database demotion takes effect on the next request**, and re-promotion restores access.
- **Chunked sessions:** a large session was split into five chunks, all HttpOnly, Secure and Lax. The portal reads the reassembled session, and logout deletes every chunk.
- **Expired access token:** the proxy refreshes it (`refresh_token` grant), the portal keeps working, and the rewritten cookies keep their flags.
- **Recovery:** the forgot-password confirmation is identical for known and unknown addresses. The reset link updates the password and leaves no session, **another signed-in browser is signed out on its next request**, and the new password works.
- The server log contained no email, token, JWT or password.

**With PR #40 and PR #45 added** (disposable, read-only use of the team's PRs), 15 of 15 Server Action **writes** passed with HttpOnly cookies against real RLS:
- a profile update, with role and email unchanged;
- save, duplicate save, list, an unpublished entry and remove by id for saved resources;
- a guest save writes nothing;
- contact enquiries, signed in (the owner set by the database) and as a guest;
- a resource enquiry;
- per-user portal isolation.

A booking resolved its service UUID; an unpublished service saved nothing. Two findings came out of this: F3 and F16.

### 4.3 Header check (local production build, 28 December 2026)

Historic: this predates the full CSP. Current CSP results are in [CONTENT_SECURITY_POLICY.md](CONTENT_SECURITY_POLICY.md).

`curl` showed the five headers on `/`, `/login`, `/client` (307) and the token pages; the token pages have `Referrer-Policy: no-referrer`. The pages load no external origins: no iframes, and `next/font/google` is self-hosted at build time. No page uses camera, microphone, geolocation or payment APIs.

### 4.4 Not verified (needs the hosted smoke test)

- Real Supabase Auth (GoTrue):
  - real email delivery and link verification;
  - real rate limits and refresh-token rotation timing;
  - CAPTCHA.
- The cookie flags on a real Vercel deployment (HTTPS, a real domain, Safari).
- Hosted PostgREST and gateway behaviour.

**S3 is therefore not claimed as verified in production.** The checklist is in the W5 status report (hosted authentication smoke test).

## 5. Still open before production

| Item | Needs |
| --- | --- |
| S1 CAPTCHA, S2 rate limiting | Code: PR #52, awaiting review. Then provider set-up and the hosted checkpoint (`PROVIDER_CONFIGURATION.md` in PR #52). **Launch blocker** once PR #40 is live |
| F18 hosted email | Custom SMTP on a verified domain (dashboard owner). **Launch blocker** |
| S6 and S3 hosted verification | The hosted authentication smoke test on dev and on a Vercel preview |
| F3 consultation log | Utsab: one line, `errorSummary(error)`, before PR #40 goes live |
| F16 resource enquiry | Prokash: push `62a990d` into PR #40 |
| F17, F19 admin adapters | Prokash: explicit columns, distinct update results, bounded pagination |
| F5 HSTS | Custom-domain decision (full CSP: PR #53) |
| F7 enumeration with confirmation off | Keep confirmation on in every hosted project |
| Supabase settings review (§3) | Dashboard owner, per project |
