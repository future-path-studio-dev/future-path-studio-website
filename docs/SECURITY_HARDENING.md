# Production authentication security (W5-B3)

Branch `fix/w5-binaya-production-auth-security`, based on `develop` at `9d484c3`. This builds on [AUTH_INTEGRATION.md](AUTH_INTEGRATION.md), which tracks requirements S1–S6.

**Summary.**

- Implemented and tested here:
  - HttpOnly session cookies (S3)
  - safe error logging
  - baseline security headers
- Not implemented, because each needs a team or client decision and an external service:
  - CAPTCHA (S1): a recommendation only.
  - Distributed rate limiting (S2): a design contract only.
- Nothing here creates a provider account, turns on Supabase Attack Protection or changes a Supabase project. No control in this document is claimed to be active unless it says so.

## 1. Changes in this branch

| Change | Files | Verified by |
| --- | --- | --- |
| **S3: HttpOnly session cookies.** The server client and the proxy pass `cookieOptions` to `@supabase/ssr`: `httpOnly: true`, `sameSite: "lax"`, `path: "/"`, plus `secure: true` in production builds. | `lib/supabase/cookies.ts` (new), `lib/supabase/server.ts`, `lib/supabase/proxy.ts`, comment in `lib/supabase/client.ts` | `tests/unit/auth/sessionCookies.test.ts`: 7 tests running the real `@supabase/ssr` and `auth-js` with only the network and the Next cookie store faked. A real-browser check (§4). |
| **Safe error logging.** Failures are logged as `name code=… status=…` only. The message, stack, cause and response body are dropped, and each kept field must match a strict pattern. Before this change, sign-in, registration, password-reset request, sign-out, session verification, proxy refresh and contact-enquiry failures logged the whole error object. | `lib/errorSummary.ts` (new), `features/auth/authService.ts`, `features/auth/session.ts`, `lib/supabase/proxy.ts`, `features/enquiries/submitEnquiry.ts` | `tests/unit/security/errorSummary.test.ts` (8), `tests/unit/security/safeLogging.test.ts` (8): every site is fed an error whose message, cause and body contain an email address, a project URL and a JWT, and the log is checked for all three. |
| **Security headers** on every route: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone, geolocation, payment, usb off). The token pages keep the stricter `Referrer-Policy: no-referrer` from `proxy.ts`. | `next.config.ts` | `curl` against `next start` on a production build (§4). |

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

## 2. Audit findings

Audited on 21 December 2026 against `develop` at `9d484c3` plus this branch.

| # | Area | Finding | Status |
| --- | --- | --- | --- |
| F1 | Session cookies | `httpOnly: false` (the `@supabase/ssr` default); any XSS could read the tokens. | **Fixed** (S3) |
| F2 | Error logs | Seven sites logged full error objects. Supabase and fetch errors can include request URLs, emails and response bodies. | **Fixed** |
| F3 | Error logs, other owner | `features/consultations/submitConsultation.ts:38` (Utsab) logs the full error object. Not changed: it is another member's file. | **Report**: use `errorSummary(error)` there |
| F4 | Clickjacking and sniffing | No security headers outside the token pages. | **Fixed** (baseline) |
| F5 | Content-Security-Policy | No script or style CSP. One needs nonces through the proxy and a review of inline styles and scripts in every page, which affects all members' UI. HSTS is set by Vercel on its own domains; a custom domain needs a decision. | **Open**: W6 task, needs review |
| F6 | Brute force and abuse | No CAPTCHA; all auth calls come from the server's IPs, so Supabase's per-IP limits see the server, not the user. | **Open**: S1 and S2 |
| F7 | Account enumeration | Forgot Password is always neutral. Registration is neutral while email confirmation is on, because Supabase hides existing accounts. **With confirmation off**, Supabase returns `email_in_use` and Register shows "We could not create an account with these details. If you already have an account, try logging in." That reveals that the address exists. | **Open**: keep confirmation on in every hosted project (configuration, §5) |
| F8 | Login timing | Response-time differences between existing and unknown emails are Supabase's behaviour. They are not measurable from this code. | **Accepted**: covered by S1 and S2 |
| F9 | Input bounds | Auth fields are bounded: email ≤ 254, names ≤ 80, password 8–128, token hash 16–512 and pattern-checked. Contact and booking fields have maximum lengths. Server Action bodies are capped at Next's default 1 MB. | **OK** |
| F10 | Open redirects | No redirect or `next` parameter exists. Every destination is a fixed path, and email links are built from `NEXT_PUBLIC_SITE_URL` only (see AUTH_INTEGRATION.md §Preventing redirects). | **OK** |
| F11 | CSRF | Every state change is a Server Action. Next.js checks `Origin` against `Host`, and `serverActions.allowedOrigins` is not widened. Cookies are `SameSite=Lax`. Email links need a user-initiated POST. | **OK** |
| F12 | Client credential exposure | Only `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `NODE_ENV` are read. No service-role or secret key exists anywhere in the code. A scan of the production client bundle found no publishable key either, because the browser client is not imported. | **OK** |
| F13 | Admin operations | No admin mutation exists on `develop`. `/admin-preview` returns 404 outside `next dev`. `requireAdmin()` and RLS `is_admin()` protect `/admin`. | **OK**: future admin actions must call `requireAdmin()` themselves |
| F14 | Privilege caching | Roles are memoised with React `cache()` for a single request only. A demotion takes effect on the next request (S5, verified on hosted dev on 14 December 2026). | **OK** |
| F15 | Proxy not a boundary | Pages call `requireUser()` or `requireAdmin()` inside Suspense, and the proxy only redirects early. A non-admin opening `/admin` receives a streamed redirect to `/client`, and no admin content is rendered (§4). | **OK** |

## 3. Recommendations that need a decision

### S1: CAPTCHA (recommendation only, nothing activated)

**Recommended: Cloudflare Turnstile, verified by Supabase Auth (Attack Protection).**

- **Why Turnstile.**
  - It is free with no request cap for this scale, and usually invisible to people.
  - It does not use the visitor's data for advertising, which suits a client-facing site.
  - Supabase verifies the token itself, so the app holds no CAPTCHA secret.
  - hCaptcha is the supported alternative. Choose it only if the client prefers it.
- **Where:** Login, Register and Forgot Password.
  - Reset Password and Confirm Email are already protected by single-use tokens.
  - Contact and booking forms are not Supabase Auth calls. They would need the app to verify the token itself (siteverify), which belongs to S2's design.
- **Implementation outline (about 1–1.5 days including tests):**
  1. The client or team creates a Turnstile site. This is an external account and needs approval.
  2. Add the site key as `NEXT_PUBLIC_TURNSTILE_SITE_KEY`.
  3. Enter the secret only in Supabase Dashboard → Auth → Attack Protection, per project (dev first).
  4. Add a Turnstile widget to the three forms. This changes Figma-designed components, so it needs a design review with Shahim and Utsab.
  5. Pass the token through the Server Actions as `options.captchaToken` to `signInWithPassword`, `signUp` and `resetPasswordForEmail`.
  6. Map Supabase's captcha failure to a new form state: "Please complete the verification and try again."
  7. Reset the widget after each submit, because tokens are single-use.
- **Do not** enable Attack Protection on a project before the forms send tokens. Every login, registration and reset would then fail.

### S2: distributed rate limiting (design contract only)

Nothing is implemented. A process-local, in-memory limiter is **not** acceptable on Vercel: each instance and each cold start has its own memory, so the limit would not hold. The contract below is what an implementation must meet.

- **Store.** A shared store with atomic increment and expiry, for example Upstash Redis (`@upstash/ratelimit`, sliding window) or Vercel KV/Redis. The client or team must approve an account and the cost. The free tiers cover this site's volume.
- **Where it runs.** Inside the Server Actions, after validation and before the Supabase call. Not in the proxy: Server Actions POST to the page URL, and the proxy is not a security boundary.
- **Keys.** Hash all identifiers with HMAC-SHA-256 and a server-only secret, so the store never holds raw emails or IP addresses.
  - **Client IP:** the first address in `x-forwarded-for` as set by Vercel. It is only trustworthy on Vercel, so document it and treat a missing value as `unknown-ip`, a shared bucket.
  - **Email:** lower-cased and trimmed.

  | Action | Per IP | Per email |
  | --- | --- | --- |
  | sign-in | 10 / 15 min | 5 / 15 min |
  | register | 5 / hour | — |
  | password-reset request | 5 / hour | 3 / hour |
  | reset or confirm submit | 10 / 15 min | — |
  | contact or booking submit | 5 / hour | — |

  Final numbers need the client's agreement.
- **Response.** A new generic `rate_limited` result: "Too many attempts. Please wait a few minutes and try again."
  - It is returned whether or not the email exists.
  - On Forgot Password, the neutral confirmation stays as it is, and the email is silently not sent.
- **When the store is unavailable.** Fail **closed** for sign-in, register and reset requests, using the existing "Something went wrong" state. Fail **open** for contact and booking, with an error logged through `errorSummary`. Never fall back to an in-memory limit, and never skip silently: every bypass is logged.
- **Configuration.** If the store's environment variables are missing in a production build, the build or startup must fail, with an allow-list for local development. Protection is never silently turned off.
- **Tests.** A fake store in unit tests. One integration test against a local Redis.

### Supabase settings to review (configuration, no code)

Do this per project, dev first, by the dashboard owner:

- Auth rate limits (sign-ups, sign-ins, OTP and verify, email sends).
- Email confirmation must stay **on** (F7).
- "Secure password change" and minimum password length must match the app's 8–128 range.
- JWT expiry: one hour or less.
- Refresh-token reuse interval and rotation on.
- Custom SMTP before launch, because the built-in sender's rate limit is very low.

## 4. Verification

All checks below ran locally on Node 22.24.0. No hosted Supabase project was used.

- **Unit tests** (Vitest 5.1.2): see the final report for the full-suite numbers. The new tests are 23: cookies 7, `errorSummary` 8, safe logging 8.
- **Headers.** Production build (`next build`, exit 0) served by `next start` on `127.0.0.1`, with dummy Supabase values. `curl` showed:
  - the five headers on `/`, `/login`, `/client` (307 to `/login`), `/reset-password?token_hash=…` and `/auth/confirm?token_hash=…`;
  - on the two token pages, `Referrer-Policy` is `no-referrer`.
- **Real browser, fake Auth server.**
  - Setup:
    - a copy of this branch built for production and served by `next start` on `localhost`;
    - Supabase Auth and `rpc/is_admin` replaced by a local fake server on `127.0.0.1`, with a synthetic account;
    - Playwright's Chromium.
  - Results, 19 of 19 passed:
    - Guests are redirected from `/client` and `/admin`.
    - A wrong password shows the generic error and sets no cookie.
    - Login sets `sb-…-auth-token` with **HttpOnly, Secure, SameSite=Lax, Path=/**, and **`document.cookie` is empty**.
    - `/client` renders the signed-in portal from the HttpOnly session, and survives a reload.
    - A client opening `/admin` is redirected to `/client` with no admin content.
    - Logout clears the cookies; `/client` then redirects, and Back does not show the portal.
    - A valid recovery link updates the password and leaves no session.
    - Expired and malformed recovery links are refused.
    - The server log contained no email, token or JWT.
  - **This is not a test against real Supabase Auth.** Real email delivery, real token verification and real rate limits were not exercised. See S6 and AUTH_INTEGRATION.md's [checklist](AUTH_INTEGRATION.md#real-development-project-test-checklist).

## 5. Still open before production

| Item | Needs |
| --- | --- |
| S1 CAPTCHA | Provider decision, account, design review, ~1–1.5 days |
| S2 rate limiting | Store decision, account, limits agreed, ~2 days |
| S6 real-project checks | A run of the existing checklist on dev |
| F3 consultation log | Utsab: a one-line change to `errorSummary(error)` |
| F5 full CSP and HSTS | W6 review across all pages; custom-domain decision |
| F7 enumeration with confirmation off | Keep confirmation on in every hosted project |
| Supabase settings review (§3) | Dashboard owner, per project |
| S3 on hosted dev | One login, logout and recovery pass on a Vercel preview to confirm the flags in a real deployment |
