# S1 CAPTCHA and S2 distributed rate limiting — implementation plan

**Status: implemented LOCALLY on branch `feature/w6-binaya-abuse-protection` (29 December 2026), awaiting approval.** Not merged, not deployed, and no provider account exists.
- The code fails closed in production builds until the providers are configured (§4.5), so it must not be merged before step 2 of §7.
- **Important addition:** application-level protection alone can be bypassed through the Supabase REST API. See [PUBLIC_SUBMISSION_SECURITY.md](PUBLIC_SUBMISSION_SECURITY.md) for the reproduction and the database submission gate.

- No provider account exists, no credential has been created, and no Supabase setting has been changed.
- Implementation map:
  - `features/abuse/` (guard, Turnstile verifier, Upstash REST limiter, trusted IP, HMAC keys, config);
  - `components/security/TurnstileField.tsx`;
  - `components/auth/ProtectionNotice.tsx`;
  - `tests/unit/abuse/` (42 tests).
- **Deviation from this plan:** the limiter uses the Upstash REST API directly (fixed window, atomic `/multi-exec`), not the `@upstash/ratelimit` SDK. That avoids a new dependency and the SDK's allow-on-timeout default.

Prepared 28 December 2026 by Binaya. Provider facts were checked against the official documentation on that date; links are in §9. Re-check prices and limits before approval.

**Recommendation:**
- **S1:** Cloudflare Turnstile.
  - Login, Register and Forgot Password: verified by Supabase Auth.
  - Contact, booking and resource enquiry: verified by the app.
- **S2:** Upstash Redis with `@upstash/ratelimit`, called from the Server Actions.

Neither choice needs a service-role or secret Supabase key.

## 1. Why both are needed

- Every Supabase Auth call in this app is made **from the server** with the publishable key.
  - Supabase's per-IP auth limits therefore count the server's IP addresses (Vercel's), not the visitor's.
  - One abuser can exhaust the shared bucket for everyone, or spread attempts so they never hit it.
- Supabase can rate-limit by the real visitor IP through `Sb-Forwarded-For`, but only for requests made with a **secret** API key. This app deliberately uses no secret key on the server.
- So the app enforces its own per-visitor and per-email limits (S2), and CAPTCHA (S1) raises the cost of automation.
- **Public submissions** go straight into the database (PR #40): contact enquiries, bookings and resource enquiries. Without S1 and S2, a script can fill the admin inbox and the database. This becomes a **launch blocker** the moment PR #40 merges.

## 2. Accounts and costs

| Item | Who creates it | Cost (official pages, 28 Dec 2026) |
| --- | --- | --- |
| Cloudflare account + one Turnstile widget per environment | Client (owns the domain) or the team with client approval | Free plan: up to 20 widgets, unlimited challenges and verification requests, 10 hostnames per widget. Enterprise only for "any hostname" widgets and over 10 hostnames |
| Upstash account + one Redis database | Client or team with approval | Free: 1 database, 500K commands/month, 250 MB data, 10 GB bandwidth. Pay as you go: $0.20 per 100K commands. A budget cap can be set |
| Supabase CAPTCHA setting | Dashboard owner, per project | Included |

**Volume estimate.**
- A sliding-window `limit()` costs 4–5 Redis commands. An auth action checks two keys (IP and email), so it costs about 10 commands.
- The free tier therefore covers about **50,000 protected submissions a month**.
- `ephemeralCache` answers already-blocked keys without any Redis command.

**Preview hostnames (to confirm before approval).**
- The free plan allows 10 hostnames per widget, and Vercel preview URLs change per deployment.
- Use the Turnstile **test keys** for Preview (§6), and a real widget only for the dev domain and production.

## 3. Environment variables

| Variable | Where | Secret? | Notes |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Vercel: Production, Preview, Development | No | Site key for the widget |
| `TURNSTILE_SECRET_KEY` | Vercel: Production, Preview | **Yes** | Only for the app's own siteverify calls (contact, booking, resource enquiry). Supabase holds its own copy for auth |
| `UPSTASH_REDIS_REST_URL` | Vercel: Production, Preview | **Yes** (with the token) | Read by `Redis.fromEnv()` |
| `UPSTASH_REDIS_REST_TOKEN` | Vercel: Production, Preview | **Yes** | |
| `RATE_LIMIT_KEY_SECRET` | Vercel: Production, Preview | **Yes** | 32+ random bytes. HMAC key, so Redis never stores raw IPs or emails |

- Secrets never use the `NEXT_PUBLIC_` prefix and never go into `.env.example` values; names only.
- **Startup check.** A production build without the S2 variables must fail at startup with a clear error. Protection is never silently disabled. Local development without them uses an explicit, logged development-only mode (§4.5).

## 4. Design

### 4.1 Where checks run (exact integration points)

Order inside every protected Server Action:

1. Validate the input (existing code).
2. Check the rate limit.
3. Verify the CAPTCHA, where the app verifies.
4. Make the Supabase call or write.

The rate limit runs before CAPTCHA so a flood of bad tokens is cheap to reject.

| Action (file) | Owner | Rate limit | CAPTCHA |
| --- | --- | --- | --- |
| `signIn` (`features/auth/authService.ts`) | Binaya | IP + email | token → `signInWithPassword({ …, options: { captchaToken } })`; Supabase verifies |
| `register` (same) | Binaya | IP | token → `signUp({ …, options: { captchaToken, data } })` |
| `requestPasswordReset` (same) | Binaya | IP + email | token → `resetPasswordForEmail(email, { captchaToken })` |
| `confirmEmail`, `resetPassword` (same) | Binaya | IP | none (single-use emailed token) |
| `submitEnquiry` (`features/enquiries/submitEnquiry.ts`) | Binaya | IP | app siteverify |
| `submitConsultation` (`features/consultations/submitConsultation.ts`) | Utsab | IP | app siteverify |
| `requestResourceEnquiry` (`features/resources/requestResourceEnquiry.ts`) | Prokash (PR #40 / 62a990d) | user id | app siteverify (optional: already requires sign-in) |
| `saveResource`, `removeSavedResource`, `updateProfile` (PR #45) | Utsab | user id, generous | none (signed-in only) |

**Provider changes (Binaya):**
- `AuthProvider.signIn`, `register` and `requestPasswordReset` take an optional `captchaToken`.
- `supabaseProvider.ts` maps the `captcha_failed` error code to a new outcome, `captcha_failed`. It maps `over_request_rate_limit` and `over_email_send_rate_limit` to `rate_limited`.

**Form changes (design review with Shahim and Utsab, since these are Figma components):**
- Add a Turnstile widget with explicit rendering to Login, Register, Forgot Password, Contact, Booking and the resource enquiry dialog.
- `action` names `login`, `register`, `reset`, `contact`, `booking` and `resource_enquiry` (the limit is 32 characters).
- The token is posted in the form field `cf-turnstile-response`.
- Call `turnstile.reset()` after every submit, because tokens are single-use. `refresh-expired: "auto"`.

### 4.2 Token verification (app siteverify, contact/booking/enquiry)

- `POST https://challenges.cloudflare.com/turnstile/v0/siteverify` with `secret`, `response`, `remoteip` (the trusted IP, §4.3) and an `idempotency_key` (UUID) for one retry on `internal-error`.
- **Reject before calling** when the token is missing, not a string, or longer than **2048** characters.
- **Accept only when all of these hold:**
  - `success === true`;
  - `action` equals the form's action;
  - `hostname` is in an allow-list per environment.
- **Validity.** Tokens are valid for 5 minutes and are single-use. Cloudflare's reuse detection is eventually consistent, so the rate limit (S2) stays necessary even with CAPTCHA.
- **Timeout:** 3 s with `AbortSignal.timeout`.
- **Failure behaviour.** Fail closed: a timeout, a network error or a 5xx gives the user "We couldn't verify the form right now. Please try again in a moment." Log `errorSummary()` plus the Turnstile error codes. Never log the token.
- **Auth forms.** Supabase performs the verification. The app only forwards the token and maps `captcha_failed` to "Please complete the verification and try again."

### 4.3 Distributed rate-limit keys

- **Client IP.** On Vercel, use `x-vercel-forwarded-for`. Vercel overwrites client-supplied forwarding headers, and this one stays reliable even if another proxy is later put in front. Fall back to `x-forwarded-for` (first value), then the literal `unknown`, which is one shared, stricter bucket.
  - Outside Vercel, these headers are spoofable, so local development uses the development mode in §4.5.
- **Key format.** `fps:rl:v1:<action>:<scope>:<HMAC-SHA-256(RATE_LIMIT_KEY_SECRET, value)>`.
  - The scope is `ip`, `email` or `user`.
  - Emails are trimmed and lower-cased first.
  - No raw IP, email or user id is stored in Redis or in analytics. `analytics: false` (the default), and no `denyList` with raw values.
- **Algorithm.** `Ratelimit.slidingWindow`, regional (not multi-region), with `ephemeralCache` created at module scope and a short `timeout` (1 s).

### 4.4 Proposed limits (need the client's agreement)

| Action | Per IP | Per email / user | Notes |
| --- | --- | --- | --- |
| Sign-in | 10 / 15 min | 5 / 15 min | Failed and successful attempts both count |
| Register | 5 / hour | — | |
| Forgot password | 5 / hour | 3 / hour | When limited, "Too many attempts" is shown. That reveals nothing about which accounts exist, because attempts are counted for every address |
| Confirm email / reset password submit | 10 / 15 min | — | |
| Contact enquiry | 5 / hour | — | |
| Booking | 5 / hour | — | |
| Resource enquiry | — | 10 / day per user | |
| Save / remove resource, profile update | — | 60 / 10 min per user | Abuse guard only |

**Response when limited.**
- A new `rate_limited` form state: "Too many attempts. Please wait a few minutes and try again."
- The same message is shown whether or not the account exists.

### 4.5 Provider outage behaviour (no silent fail-open)

- **Upstash.** `@upstash/ratelimit` **allows** the request when its timeout expires (`success: true`, `reason: "timeout"`). The wrapper must treat `reason === "timeout"`, a thrown error and a missing result as **unavailable**, never as allowed.
- **When the limiter is unavailable, every protected action fails closed:**
  - **Auth actions** show the existing "Something went wrong. Please try again."
  - **Public submissions** show "We can't accept the form right now. Please try again shortly, or contact us directly using the details on this page." The visitor's input is kept in the form. The visitor is told; nothing is silently dropped or silently accepted.
  - Each event is logged with `errorSummary()` and a counter for monitoring.
- **Turnstile.** As in §4.2: fail closed.
- **Development.** Without the S2 variables, `NODE_ENV=development` uses an explicit, in-memory **development-only** limiter.
  - It logs "rate limiting: development mode (not distributed)" once at startup.
  - A production build refuses to start without the real configuration. The in-memory limiter is never presented as production protection.
- **Decision for the client.** Is failing closed on public submissions during an Upstash outage acceptable? Upstash publishes an SLA on paid plans. The alternative is not to fail open, but to queue submissions, which is more work.

### 4.6 Privacy-safe error handling

- Logs use `errorSummary()` (name, code, status), plus Turnstile `error-codes` and the action name.
- They never contain tokens, IPs, emails, form contents or Redis keys.
- No user-facing message reveals whether an account exists, or which check failed beyond "verification" versus "too many attempts".

## 5. Supabase settings (dashboard owner; dev first, then production)

1. **Bot and Abuse Protection → Enable CAPTCHA → Turnstile.** Enter the secret **only after** the forms that send tokens are deployed to that environment. Enabling it first breaks every login, registration and reset.
2. **Rate limits.**
   - Review the defaults: `/token` 150 per 5 min per IP; signup, recover and OTP 30 per 5 min; verify 30 per 5 min.
   - Because all calls come from Vercel's IPs, **raise** the per-IP auth limits enough that real users are not blocked collectively. S2 then carries the per-visitor limit.
   - Do not enable IP forwarding: it requires a secret key.
3. **Email.**
   - The built-in sender allows **2 emails per hour**.
   - Hosted dev returned SMTP 550 for password recovery (PR #44, 25 December 2026).
   - Configure custom SMTP with a verified sending domain before any real testing or launch.
4. **Email confirmation stays on.** It keeps registration neutral.

## 6. Test plan

**Unit, no network:**
- Fake Redis and fake siteverify.
- Every action:
  - allowed;
  - limited → `rate_limited`;
  - limiter `reason: "timeout"` → unavailable, **not** allowed;
  - limiter throws → unavailable;
  - CAPTCHA missing, too long, failed, wrong action, wrong hostname or timeout → rejected.
- Keys contain no raw email or IP.
- Logs contain no token, email or IP.

**Turnstile test keys:**
- Site keys:
  - `1x00000000000000000000AA`: always passes;
  - `2x00000000000000000000AB`: always fails.
- Secret keys:
  - `1x0000000000000000000000000000000AA`: always passes;
  - `2x0000000000000000000000000000000AA`: always fails;
  - `3x0000000000000000000000000000000AA`: always reports "token already spent".
- Dummy token: `XXXX.DUMMY.TOKEN.XXXX`.
- With a test secret, `hostname` is always `example.com`, and there is no `action`. The allow-list check must accept that **only** when the test secret is configured.

**Local integration:**
- A local Redis behind an Upstash-compatible REST proxy (for example `serverless-redis-http`) in the disposable stack.
- Ten sign-ins → the 11th is limited.
- Stopping Redis → actions fail closed.

**Playwright:**
- Forms render the widget with the test site key.
- Submitting without completing it is rejected.
- `turnstile.reset()` after a submit.

**Hosted dev (after approval):**
- Turnstile **test secret** in the dev Supabase project first, then the real secret.
- Check the full auth smoke test (hosted checklist) with CAPTCHA on.

## 7. Deployment order

1. Approval of providers, accounts, budget cap and limits.
2. Create the Turnstile widgets (dev domain, production) and the Upstash database (region close to the Vercel functions). Set a budget cap.
3. Add the Vercel environment variables per environment. Preview uses the Turnstile test keys.
4. Merge and deploy the code (widgets, token forwarding, siteverify, limiter). Supabase CAPTCHA is still **off**; the auth forms send tokens that Supabase ignores.
5. Smoke-test on Preview and dev.
6. Turn on Supabase CAPTCHA for dev. Run the smoke test again.
7. Production: deploy, then turn on Supabase CAPTCHA, then run the smoke test.

## 8. Rollback

- **CAPTCHA breaks auth.** Turn **off** Supabase CAPTCHA in the dashboard first (immediate). Then roll back the deployment if the widget itself is at fault.
- **Limiter blocks real users.** Raise the limits by redeploying with new numbers, or roll back to the previous deployment in Vercel.
  - There is no runtime "off" switch by default, so protection cannot be disabled silently.
  - An explicit emergency switch is a separate client decision. If chosen, it must log loudly on every request while it is on.
- **Upstash outage.** Actions fail closed (§4.5). Recovery is automatic when Upstash returns. If the outage lasts, the options are a Vercel rollback to a build before S2, which is a deliberate operator action and must be recorded, or switching to a new Upstash database.
- **Removing the providers entirely.** Turn off Supabase CAPTCHA, deploy without the widgets and limiter, delete the environment variables, then delete the Turnstile widgets and the Upstash database.

## 9. Sources (checked 28 December 2026)

- Turnstile:
  - plans: https://developers.cloudflare.com/turnstile/plans/
  - server-side validation: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
  - testing: https://developers.cloudflare.com/turnstile/troubleshooting/testing/
  - client-side rendering: https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/
- Supabase:
  - CAPTCHA: https://supabase.com/docs/guides/auth/auth-captcha
  - rate limits: https://supabase.com/docs/guides/auth/rate-limits
  - IP forwarding: https://supabase.com/docs/guides/auth/rate-limits/ip-forwarding
- Upstash:
  - pricing: https://upstash.com/pricing/redis
  - ratelimit: https://upstash.com/docs/redis/sdks/ratelimit-ts/overview
  - algorithms and costs: https://upstash.com/docs/redis/sdks/ratelimit-ts/algorithms
- Vercel request headers: https://vercel.com/docs/headers/request-headers
- In this repository's `node_modules`: `@supabase/auth-js` accepts `captchaToken` on `signInWithPassword`, `signUp` and `resetPasswordForEmail`, and defines the error codes `captcha_failed`, `over_request_rate_limit` and `over_email_send_rate_limit`.

**Not stated in Supabase's CAPTCHA guide** (verify on dev before production):
- the full list of methods that require the token;
- the exact behaviour of calls without a token once CAPTCHA is on;
- whether the Turnstile test secret is accepted by Supabase.
