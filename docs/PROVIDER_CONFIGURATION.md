# Provider configuration: Turnstile, Upstash and Supabase Auth protection

**Status: prepared 29 December 2026 (Binaya). Providers approved for development use. No account, widget, database, budget or dashboard setting has been created or changed.** Each step marked **(approval)** needs written approval first.

Related: `PUBLIC_SUBMISSION_SECURITY.md` (database gate), `S1_S2_IMPLEMENTATION_PLAN.md` (design), `CONTENT_SECURITY_POLICY.md` (CSP branch).

## 1. Environment variables

All values go into Vercel → Project → Settings → Environment Variables, per environment. Never commit them, never put them in `NEXT_PUBLIC_*` unless listed as public, never paste them into tickets or chat.

| Variable | Scope | Required for | Format / source | Notes |
|---|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | public | everything | Supabase → Settings → API | Existing. Preview and dev use the **dev** project |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | public | everything | Supabase → Settings → API keys | Existing. Public by design; the database gate does not rely on it being secret |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | public | widget rendering; adds `challenges.cloudflare.com` to the CSP | Cloudflare → Turnstile → widget | Preview: test key `1x00000000000000000000AA` |
| `TURNSTILE_SECRET_KEY` | server, **sensitive** | app-verified forms (contact, booking, resource enquiry) | same widget | Preview: test secret `1x0000000000000000000000000000000AA`. A test secret with `VERCEL_ENV=production` is refused (misconfigured) |
| `TURNSTILE_ALLOWED_HOSTNAMES` | server | hostname check on siteverify | comma-separated, e.g. `dev.example.org,www.example.org` | Ignored for test secrets (they answer `example.com`) |
| `UPSTASH_REDIS_REST_URL` | server | all rate limits | Upstash → database → REST API | Must be `https://` |
| `UPSTASH_REDIS_REST_TOKEN` | server, **sensitive** | all rate limits | same page (standard token, not read-only) | |
| `RATE_LIMIT_KEY_SECRET` | server, **sensitive** | all rate limits | ≥ 32 random characters (`openssl rand -hex 32`) | HMACs IPs and emails before they reach Redis; rotating it resets all counters |
| `SUBMISSION_GATE_KEY_ID` | server | public submissions | `[a-z0-9]{1,16}` | See gate doc §6 |
| `SUBMISSION_GATE_KEY` | server, **sensitive** | public submissions | 64 hex chars from `private.create_submission_gate_key()` | Per environment |
| `VERCEL`, `VERCEL_ENV` | set by Vercel | client-IP trust, production checks | — | Do not set by hand |

**Never set:** a Supabase service-role or secret key (the app does not use one), `TURNSTILE_*` production keys on Preview, or the production gate key outside production.

## 2. Modes and environment boundaries

The mode is decided at start-up from the variables above (`features/abuse/config.ts`) and logged once, by variable **name** only.

| Environment | Mode | Rate limiting | CAPTCHA | Gate key | Behaviour |
|---|---|---|---|---|---|
| Local `next dev`, nothing set | `development` | in-memory, per process (not distributed) | none | optional | Logged warning at start-up. Public forms work only if a local gate key and a local database with the gate are configured |
| Local / CI test builds | `misconfigured` unless fully configured | — | — | — | Every protected action refused ("Something went wrong" / "We can't accept the form right now") |
| Vercel Preview | `enforcing` | Upstash **dev** database | Turnstile **test** keys | dev key | Dev Supabase project only |
| Hosted dev | `enforcing` | Upstash dev database | Turnstile dev widget | dev key | |
| Production (out of scope now) | `enforcing` | Upstash production database | production widget | production key | Separate approval and runbook |

Any partial configuration is `misconfigured` and fails closed. There is no "off" switch and no fallback to the in-memory limiter in a production build.

## 3. Provider set-up (approval)

### 3.1 Cloudflare Turnstile (free)

1. Cloudflare dashboard → Turnstile → Add widget. Name `future-path-studio-dev`. Mode **Managed**. Hostnames: the dev domain (and the production domain later in a separate widget). Free plan: up to 20 widgets, 10 hostnames each.
2. Copy the site key into `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and the secret into `TURNSTILE_SECRET_KEY` (dev environment only).
3. Preview deployments use the documented **test keys** (they work on any hostname including `localhost` and always pass); never the real secret.
4. Supabase Auth uses the **same** widget's secret (§4) so one token type works for both.

### 3.2 Upstash Redis

1. Create one Redis database, region closest to the Vercel functions (Vercel default `iad1` → AWS us-east-1), TLS on, eviction **off**.
2. **Plan:** free tier for dev. For production, pay-as-you-go **with a monthly budget cap** (see §5: a flood can exhaust the free quota and, because the limiter fails closed, block every protected form until the month resets).
3. Copy the REST URL and standard token into the Vercel variables.

### 3.3 Supabase Auth (dashboard owner)

See §4.

## 4. Supabase-native authentication protection (mandatory)

The `/auth/v1` endpoints (sign-up, password sign-in, recovery, resend, OTP/magic link) accept direct requests with the public publishable key, so the app's checks on the login, registration and reset forms can be skipped by a bot. Supabase enforces its own controls on those endpoints:

| Setting | Value | Why |
|---|---|---|
| Authentication → Attack Protection → **CAPTCHA**: Turnstile, secret = the Turnstile widget secret | **On**, but only **after** the app version whose auth forms send `captchaToken` is deployed to that environment | Closes the direct-call bypass. Supabase requires `captcha_token` on `/signup`, `/token?grant_type=password`, `/recover`, `/resend`, `/otp`, `/magiclink`; refresh and PKCE exchanges are exempt |
| App behaviour with CAPTCHA on | The app **forwards** the token (`options.captchaToken`) and never calls siteverify for auth actions | Turnstile tokens are single use; verifying in the app first would make Supabase reject them (`timeout-or-duplicate`) |
| Rate limits → sign-up/sign-in, OTP/recovery, verify, token refresh | Review; raise per-IP values moderately | Supabase counts per **client IP**, and every app-driven auth call arrives from Vercel's IPs, so a shared bucket (defaults: 30 / 5 min for sign-up/recovery/OTP/verify, 150 / 5 min for `/token`) is used by all visitors at once. The app's Upstash limits carry the per-visitor limit |
| IP address forwarding (`Sb-Forwarded-For`) | **Off** | Requires a Supabase **secret** key on the server, which this project does not use |
| Email confirmations | On | Registration stays neutral; unconfirmed users cannot sign in |
| Anonymous sign-ins, manual linking | Off | Anonymous sign-ins would create authenticated users without the registration form |
| Custom SMTP (approval) | Required before testing recovery or launch | Built-in sender: 2 emails per hour project-wide, and hosted dev already returned SMTP 550 (PR #44) |

**Verification after enabling (hosted dev):** a direct `POST /auth/v1/signup` with the publishable key and no `captcha_token` returns **400** "captcha protection: request disallowed"; the registration form still works.

## 5. Rate limits: recommended values and justification

One check = one Upstash `multi-exec` transaction of three commands (SET … NX, INCR, PTTL). Limits run **before** CAPTCHA, so floods of bad tokens are cut off cheaply.

| Action | Limit (fixed window) | Justification |
|---|---|---|
| Sign-in | 10 / 15 min per IP; 5 / 15 min per email | A person mistyping a password rarely needs more than 5 tries; per-email stops spraying one account from many IPs; per-IP allows a shared office/NAT a few users |
| Register | 5 / hour per IP | Genuine households/offices register rarely; bots register in bulk |
| Forgot password | 5 / hour per IP; 3 / hour per email | Each request can send an email (cost, SMTP reputation); per-email stops mail-bombing one inbox; counted for every address so the response does not reveal whether an account exists |
| Reset password / confirm email submit | 10 / 15 min per IP | Token-protected; limit only stops hammering |
| Contact enquiry | 5 / hour per IP | Real visitors send one or two; protects the admin inbox |
| Booking | 5 / hour per IP | Same |
| Resource enquiry | 10 / day per user | Signed-in; per-user is the meaningful identity |

Values are a starting point for the client to confirm; they change by redeploying, never by a runtime switch.

**Expected usage (estimate, dev and early production):**

| Monthly volume (assumed) | Checks | Commands (×3) |
|---|---|---|
| 2,000 sign-ins (2 scopes) | 4,000 | 12,000 |
| 500 registrations, 500 confirmations | 1,000 | 3,000 |
| 300 reset requests (2 scopes) + 300 resets | 900 | 2,700 |
| 300 contact, 200 booking, 300 resource enquiries | 800 | 2,400 |
| **Total** | **≈ 6,700** | **≈ 20,000 (≈ 4 % of the 500K free commands)** |

Each refused flood request also costs one check (3 commands): about **165,000 flood requests per month** exhaust the free tier. When the quota is exceeded Upstash returns an error, the limiter reports "unavailable" and every protected action is refused until the month resets. For production, pay-as-you-go ($0.20 per 100K commands) with a **budget cap of about US$10/month** keeps a large flood affordable (≈ 5M commands) while bounding cost. Turnstile has no request limit on the free plan.

## 6. Outage handling (fail closed)

| Event | Detected as | Visitor sees | Data |
|---|---|---|---|
| Upstash timeout (1 s), network error, non-200, command error, quota exceeded, odd response | limiter `unavailable` | Auth: "Something went wrong. Please try again." Forms: "We can't accept the form right now. Please try again shortly, or email us…" | Nothing written; form input kept |
| Turnstile siteverify timeout (3 s), 5xx, `internal-error` after one retry with the same idempotency key, bad secret | captcha `unavailable` | same as above | Nothing written |
| Token missing, expired or already used | `captcha_failed` | "Please complete the verification and try again." | Nothing written; widget resets |
| Too many attempts | `rate_limited` | "Too many attempts. Please wait a few minutes and try again." | Nothing written |
| Gate key missing / wrong | guard `unavailable`, or database `42501` | "We can't accept the form right now…" | Nothing written |
| Supabase CAPTCHA on but widget failed to load | Supabase `captcha_failed` | "Please complete the verification…" | — |

Recovery is automatic when the provider returns. A Vercel rollback to a build without S1/S2 does **not** reopen public submissions (the database gate stays); it would remove the app-level limits on auth forms, which Supabase CAPTCHA and Supabase limits still cover. Any such rollback is a recorded operator decision.

## 7. Accessible form states

Already implemented (`components/auth/ProtectionNotice.tsx`, `components/contact/ContactForm.tsx`, `components/security/TurnstileField.tsx`); design review by Shahim pending.

- One message per state (`features/abuse/messages.ts`), announced through the form's existing `role="status"` / `aria-live="polite"` region and shown as visible text before the form; not colour-only.
- Field values are kept on every refusal; focus is not stolen; the submit button stays operable.
- The widget is placed before the submit button, sized `flexible` (fits 320 px), uses Cloudflare's accessible managed challenge, resets automatically after an error or expiry.
- No message says whether an account exists or which check failed beyond "verification" or "too many attempts".
- Without `NEXT_PUBLIC_TURNSTILE_SITE_KEY` the widget renders nothing (development only; production is then `misconfigured` and refuses, clearly).

## 8. Safe logging and monitoring

Logged (server, Vercel function logs): event name + error code/status only.

| Log line | Meaning | Suggested alert |
|---|---|---|
| `Abuse protection is not configured; protected actions are refused: <variable names>` | Start-up misconfiguration | Any occurrence on dev/production |
| `Rate limiter request failed status=…` / `…unexpected response` | Upstash outage, auth error or quota exceeded (HTTP 400) | > 5 in 5 min |
| `Turnstile siteverify failed …` / `…rejected the request <error-codes>` | Cloudflare outage or bad secret (`invalid-input-secret`) | > 5 in 5 min; any `invalid-input-secret` |
| `Failed to save contact enquiry SubmissionWriteError code=42501` | Gate key mismatch or rotation mistake | Any occurrence |
| `Sign-in failed …` etc. (existing) | Supabase errors | existing |

Never logged: tokens, CAPTCHA responses, IP addresses, emails, form values, Redis keys, gate keys. Upstash only ever stores HMAC digests as keys and counters as values.

Dashboards to watch: Upstash daily commands (expected ≈ 700/day), Turnstile analytics (solve rate), Supabase Auth rate-limit events.

## 9. Sources (checked 29 December 2026)

- Turnstile plans: https://developers.cloudflare.com/turnstile/plans/ (Free: 20 widgets, 10 hostnames per widget, unlimited challenges)
- Turnstile server-side validation: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/ (300 s validity, single use, 2,048 characters, idempotency key, error codes)
- Turnstile testing keys: https://developers.cloudflare.com/turnstile/troubleshooting/testing/
- Turnstile CSP: https://developers.cloudflare.com/turnstile/reference/content-security-policy/ (`script-src` and `frame-src https://challenges.cloudflare.com`)
- Upstash pricing: https://upstash.com/docs/redis/overall/pricing (free: 500K commands/month, 250 MB, 1 database; pay-as-you-go $0.20 per 100K, budget cap available)
- Upstash REST API: https://upstash.com/docs/redis/features/restapi (`/multi-exec`, errors with HTTP 400)
- Supabase Auth rate limits: https://supabase.com/docs/guides/auth/rate-limits and IP forwarding: https://supabase.com/docs/guides/auth/rate-limits/ip-forwarding (secret key required)
- Supabase CAPTCHA: https://supabase.com/docs/guides/auth/auth-captcha; endpoint list from the Auth server source (`internal/api/api.go`, not stated in the docs)
- Vercel request headers: https://vercel.com/docs/headers/request-headers (`x-forwarded-for` overwritten by Vercel; `x-vercel-forwarded-for`)

Not confirmed: Upstash's HTTP status for "max requests limit exceeded" (treated as any error: fail closed); whether pg_graphql is enabled on the hosted dev project (irrelevant to the gate, see gate doc §4 R3).
