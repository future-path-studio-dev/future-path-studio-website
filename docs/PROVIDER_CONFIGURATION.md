# Provider configuration: Turnstile, Upstash, Supabase Auth protection and SMTP

**Status: revised 31 December 2026 (Binaya): test keys refused by default (§0.1), complete configuration required (§2), CAPTCHA token required on auth forms (§4).** Development providers are approved with a **$0 budget**. No account, widget, database, DNS record, key or dashboard setting has been created or changed by this work. Steps marked **(owner)** are done by a project account owner; values are typed directly into the provider or Vercel, never into chat, tickets or files.

Related: `PUBLIC_SUBMISSION_SECURITY.md` (database gate), `S1_S2_IMPLEMENTATION_PLAN.md` (design), `CONTENT_SECURITY_POLICY.md` (CSP branch).

## 0. Decision: one real development widget, no test keys on Vercel

The hosted dev Supabase project is **shared** by every Vercel Preview and the dev deployment. Supabase Auth CAPTCHA holds **one** Turnstile secret per project, so once it is enabled every auth form talking to that project must send tokens from the **real dev widget**; Cloudflare's test sitekeys produce dummy tokens that a real secret rejects. Test keys also always pass, so they are never protection.

| Where | Turnstile keys | Supabase | Reachable by |
|---|---|---|---|
| Local `next dev` / CI against the **local** stack | Cloudflare **test** keys | local stack only | the developer |
| Vercel Preview, `develop` branch domain (hosted dev testing) | **real dev widget** | hosted dev | Vercel-authenticated team members (Deployment Protection) |
| Other Preview deployments (feature branches) | real dev widget; their `*.vercel.app` hostnames are not on the widget, so the widget fails and protected forms are refused (fail closed) | hosted dev | Vercel-authenticated team members |
| Production | separate production widget (later, separate approval) | production (out of scope) | public |

### 0.1 Test keys: refused unless explicitly allowed on this machine

Enforced in code (R13, `features/abuse/config.ts`). A Cloudflare test sitekey or test secret makes the configuration `misconfigured`, so every protected action is refused, unless **all** of these hold:

1. `TURNSTILE_ALLOW_TEST_KEYS` is exactly `true`.
2. The sitekey **and** the secret are both test keys. One test key and one real key is always refused.
3. Every `TURNSTILE_ALLOWED_HOSTNAMES` entry is `localhost` or `127.0.0.1`.
4. `NEXT_PUBLIC_SUPABASE_URL`, if set, points to `localhost` or `127.0.0.1`.
5. No Vercel system variable is present (`VERCEL`, `VERCEL_ENV`, `VERCEL_TARGET_ENV`, `VERCEL_URL`, `VERCEL_REGION`, `VERCEL_DEPLOYMENT_ID`).

The same rules apply to `next dev`, `next start` and CI, so a production build can still be tested locally. The opt-in is not a bypass: rate limits, token checks and the database gate all still run, and it changes nothing for real keys. All five rules read server configuration only, never a request header or hostname.

**Limits of deployment detection.** The app cannot reliably tell where it is running. Vercel exposes its system variables only if the project setting allows it, and other hosts have none that we check. Rule 5 is therefore an extra; rules 1–4 are the control, and they do not depend on the platform. What remains: someone who deploys with test keys, the opt-in, `localhost` as the only hostname **and** a local or missing Supabase URL would be accepted. Such a deployment has no hosted database behind it, so there is nothing for it to write to.

## 1. Environment variables (Vercel)

Vercel → Project → Settings → Environment Variables. Variable **types**: *Config* (readable) and *Secret* (write-only after saving; per-environment and per-Preview-branch values). Changes apply to **new** deployments only: redeploy after editing. `NEXT_PUBLIC_*` values are inlined at **build** time.

| Variable | Type | Environments | Value source | Notes |
|---|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Config | Preview (all branches) | Supabase dev → Settings → API | Existing. Dev project only |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Config | Preview | Supabase dev → API keys | Existing; public by design |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Config | Preview | Cloudflare dev widget sitekey | **Required.** Real dev sitekey (not a test key). Fixed at build time: redeploy with a new build after changing it. Also turns on the Turnstile origin in the CSP (build time) |
| `TURNSTILE_SECRET_KEY` | **Secret** | Preview, branch `develop` | Cloudflare dev widget secret | Same secret is entered in Supabase Auth CAPTCHA |
| `TURNSTILE_ALLOWED_HOSTNAMES` | Config | Preview, branch `develop` | the `develop` branch hostname | Exact hostname(s), comma-separated |
| `UPSTASH_REDIS_REST_URL` | Config | Preview, branch `develop` | Upstash → database → REST | `https://` |
| `UPSTASH_REDIS_REST_TOKEN` | **Secret** | Preview, branch `develop` | same page (standard token) | |
| `RATE_LIMIT_KEY_SECRET` | **Secret** | Preview, branch `develop` | `openssl rand -hex 32` on your own machine | ≥ 32 characters |
| `SUBMISSION_GATE_KEY_ID` | Config | Preview, branch `develop` | e.g. `dev1` | only after the gate migration is applied |
| `SUBMISSION_GATE_KEY` | **Secret** | Preview, branch `develop` | `SELECT private.create_submission_gate_key('dev1');` (shown once) | only after the gate migration is applied |
| `TURNSTILE_ALLOW_TEST_KEYS` | — | **never on Vercel** | — | Local and CI only (§0.1) |
| `VERCEL`, `VERCEL_ENV` | set by Vercel | — | — | Never set by hand. Keep **Enable access to System Environment Variables** on: visitor addresses are trusted only when `VERCEL=1`, and without it every protected action is refused (§5.1) |

**Restricting sensitive values to trusted deployments.**
- Scope every Secret to **Preview → branch `develop`** only. Feature-branch Previews then lack them and refuse protected actions (fail closed), so code that is not yet merged never handles real provider credentials.
- Do **not** add any of these to the *Development* environment: `vercel env pull` would copy them to laptops. Local work uses the local stack and test keys.
- Do **not** add them to *Production* (out of scope).
- Keep **Deployment Protection → Standard Protection with Vercel Authentication** on (free on all plans; covers every Preview, branch and generated URL). Preview deployments are then not public. Hobby allows one external user per account, so team members need to be members of the Vercel team/project.

**Never set:** a Supabase service-role or secret key, any production key, or a Cloudflare test key or `TURNSTILE_ALLOW_TEST_KEYS` on Vercel.

## 2. Modes and environment boundaries

The mode is decided at start-up (`features/abuse/config.ts`) and logged once, by variable **name** only.

| Environment | Mode | Rate limiting | CAPTCHA | Gate key |
|---|---|---|---|---|
| Local `next dev`, nothing set | `development` (in-memory, not distributed; logged) | in-memory | none | optional |
| Local / CI with test keys, `TURNSTILE_ALLOW_TEST_KEYS=true` and a fake or real Upstash | `enforcing` | Upstash or local fake | test keys | local key |
| Preview, branch `develop` | `enforcing` | Upstash dev database | real dev widget | dev key |
| Other Previews | `misconfigured` (Secrets absent) → protected actions refused | — | — | — |
| Production | out of scope | | | |

Any partial configuration is `misconfigured` and fails closed, in `next dev` too. There is no "off" switch.

| Configuration | Result |
|---|---|
| Everything set, real keys, `VERCEL=1` | `enforcing` |
| Everything set, real keys, `VERCEL` missing or not `1` (hidden system variables, or another host) | refused (§5.1) |
| Nothing set, `next dev`, no Vercel variable | `development` |
| Nothing set, any production build or Vercel | refused |
| Any one of the six variables missing, empty or only spaces | refused |
| Invalid value: non-HTTPS Upstash URL, key secret under 32 characters, truncated or quoted Turnstile key, sitekey used as the secret, hostname with a scheme, port or wildcard | refused |
| Runtime sitekey different from the one in the build | refused |
| Test keys without the opt-in, on Vercel, with a non-local hostname or with a hosted Supabase URL | refused |
| One test key and one real key | refused |
| Both test keys, opt-in, all local | `enforcing` with test keys (warning logged) |
| Gate key missing | auth forms work; contact, booking and resource enquiry refused |
| Gate key invalid | refused |

The six variables are `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_ALLOWED_HOSTNAMES`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` and `RATE_LIMIT_KEY_SECRET`. The app cannot check that a real-looking key is genuine or belongs to the right widget. A wrong secret shows up as `invalid-input-secret` in the log on the first contact submission, which is refused.

**Build time and runtime.** Browsers use the sitekey compiled into the build, so that is the one checked. If the build had no sitekey but the runtime does, the server cannot see the difference: the page then shows that the security check is not available, and submissions are refused because they carry no token.

## 3. Provider set-up

### 3.1 Cloudflare Turnstile (free; owner)

Facts (checked 29 December 2026): free plan 20 widgets per account, 10 hostnames per widget, unlimited verifications; a hostname covers itself **and its subdomains**; wildcards are not supported; Turnstile works without the site's DNS on Cloudflare (only pre-clearance needs a Cloudflare zone, and it is not used). Tokens are single use and valid for 300 seconds.

1. Sign in to the **project-owned** Cloudflare account (create one with a shared project mailbox if none exists; no payment method is needed). Turnstile → **Add widget**.
2. Name `future-path-studio-dev`; mode **Managed**; pre-clearance **off**.
3. Hostnames: the stable hostname of the `develop` branch deployment, exactly as Vercel shows it (preferably a custom domain such as `dev.<your-domain>` assigned to the `develop` branch in Vercel → Domains; otherwise the branch URL `…-git-develop-….vercel.app`). Do **not** add `vercel.app` (it would cover every Vercel site) and do not add `localhost` (local work uses test keys).
4. Copy the sitekey into Vercel `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and the secret straight into Vercel `TURNSTILE_SECRET_KEY` (Secret, Preview → `develop`). Later the same secret goes into Supabase (§4). Store it nowhere else.
5. Production gets its own widget later (separate approval).

### 3.2 Upstash Redis (free; owner)

Facts: free plan 1 database, 500K commands/month, 256 MB, 10 GB bandwidth; no card required. At the limit commands fail with `ERR max requests limit exceeded` (our limiter then fails closed). Adding a card upgrades the database to pay-as-you-go automatically, so **do not add a payment method** ($0 budget). Budget caps exist only on pay-as-you-go.

1. Sign in to a **project-owned** Upstash account (shared project mailbox). Create database `future-path-studio-dev`, type Regional, region AWS **us-east-1** (closest to Vercel's default `iad1`; change if the Vercel function region differs), eviction off.
2. Copy the REST URL (Config) and the **standard** REST token (Secret) into Vercel, Preview → `develop`.
3. Expected use ≈ 20K commands/month (§5) = 4 % of the free quota.

### 3.3 Supabase Auth (dashboard owner)

See §4 and §10.

## 4. Supabase-native authentication protection

The `/auth/v1` endpoints accept direct requests with the public publishable key, so the app's checks on the login, registration and reset forms alone can be bypassed. Supabase-native CAPTCHA is required **before launch**, enabled only at the checkpoint below.

### 4.1 CAPTCHA enablement checkpoint (do not enable earlier)
1. The `develop` Preview is deployed with the real dev widget and Supabase CAPTCHA still **off**.
2. On that deployment, for login, register and forgot-password: the widget renders and solves, the request succeeds, and no CSP violation appears (browser console). The app forwards `captchaToken`; Supabase ignores it while CAPTCHA is off.
3. Only then: Supabase → Authentication → Bot and Abuse Protection → **Enable CAPTCHA** → provider Turnstile → paste the dev widget secret.
4. Re-test the three forms (each must still succeed) and confirm a direct `POST /auth/v1/signup` without `captcha_token` is refused ("captcha protection").
5. Rollback: turn CAPTCHA **off** in the dashboard (immediate).

**What the app checks, and what it cannot.** When enforcing, login, registration and forgot-password refuse a missing, empty, malformed or oversized token before calling Supabase, and forward an accepted one exactly once. That is a check of the token's shape only: **a non-empty token is not proof that the CAPTCHA was solved.** Only Supabase verifies it, and only while CAPTCHA is on in the dashboard. Until step 3, a caller who posts any made-up token passes the app's check, and only the rate limits apply. The app has no way to read that dashboard setting, so step 4 is the evidence that it is on.

Email confirmation and the final step of a password reset ask for no CAPTCHA: they are bound to a single-use emailed token.

The app never verifies auth tokens itself (single use: a second verification fails with `timeout-or-duplicate`); only contact, booking and resource enquiry are verified by the app, each with its own fresh token.

### 4.2 Auth rate limits: evaluation (no automatic increase)

| Limit (defaults, per IP) | Value |
|---|---|
| Sign-up, OTP, magic link, recovery, user updates | 30 per 5 min |
| Sign-in and token refresh | 150 per 5 min |
| Verify | 30 per 5 min |
| Emails (custom SMTP) | 30 per hour, project-wide |

**How the IP is seen.** Our auth calls run in Vercel functions with the publishable key and without `Sb-Forwarded-For` (forwarding requires a secret key, which this project does not hold). Supabase therefore counts each call against the **Vercel function's egress IP**, not the visitor's. Vercel egress IPs are dynamic and drawn from a pool, so visitors share buckets in an unpredictable way: in the worst case all app traffic shares one IP's bucket.

**Is the worst case a problem at our volume?** Estimated hosted-dev and early-launch volume is ≈ 2,000 sign-ins, 500 registrations and 300 recoveries per month (§5). Even with every request on one IP and a 20× peak-hour factor, sign-ins reach ≈ 10 per 5 min (limit 150) and sign-up/recovery ≈ 3 per 5 min (limit 30). The defaults are not reached.

**Proposal: keep the Supabase defaults unchanged.**
- Direct API callers (bots skipping the app) are counted on **their own** IP, so the defaults remain a real per-attacker limit; raising them would weaken exactly that protection.
- Per-visitor limits are carried by the app (Upstash, tighter: e.g. 5 sign-ups per hour per visitor IP).
- **Measure on hosted dev before any change:** during the hosted auth tests, record from Supabase → Logs → Auth the request IPs of app-driven calls (expected: a few Vercel IPs) and any `429 over_request_rate_limit`. Only if 429s hit genuine app traffic, propose a specific increase with the measured numbers, for separate approval.
- Email: keep 30/hour with custom SMTP and the 60-second per-user minimum interval.

### 4.3 Other Auth settings
| Setting | Value |
|---|---|
| IP address forwarding | Off (needs a secret key) |
| Email confirmations | On |
| Anonymous sign-ins, manual linking | Off |
| Test accounts | Created only through the normal registration and email verification flow (never created or confirmed by hand) |

## 5. Rate limits: recommended values and justification

One check = one Upstash `multi-exec` transaction of three commands (SET … NX, INCR, PTTL). Limits run **before** CAPTCHA, so floods of bad tokens are cut off cheaply.

| Action | Limit (fixed window) | Justification |
|---|---|---|
| Sign-in | 10 / 15 min per IP; 5 / 15 min per IP **and** email together | A person mistyping a password rarely needs more than 5 tries; counting the pair means nobody else can use up that person's allowance (§5.2); per-IP stops one source trying many accounts and allows a shared office/NAT a few users |
| Register | 5 / hour per IP | Genuine households/offices register rarely; bots register in bulk |
| Forgot password | 5 / hour per IP; 3 / hour per email from all sources (§5.3) | Each request can send an email (cost, SMTP reputation); per-email stops mail-bombing one inbox; counted for every address so the response does not reveal whether an account exists |
| Reset password / confirm email submit | 10 / 15 min per IP | Token-protected; limit only stops hammering |
| Contact enquiry | 5 / hour per IP | Real visitors send one or two; protects the admin inbox |
| Booking | 5 / hour per IP | Same |
| Resource enquiry | 10 / day per user | Signed-in; per-user is the meaningful identity |

Values are a starting point for the client to confirm; they change by redeploying, never by a runtime switch.

"Per IP" means the full address for IPv4 and the /64 network for IPv6. One IPv6 subscriber normally controls a whole /64 and could otherwise use a new address for every attempt.

### 5.1 Where the visitor's address comes from

- Only Vercel's edge is trusted, and only when `VERCEL=1`. The address is `x-vercel-forwarded-for`, or `x-forwarded-for` if that header is absent; Vercel overwrites both. No other header (`x-real-ip`, `forwarded`, `cf-connecting-ip`) is read.
- **`VERCEL` is not `1` with real keys:** the configuration is refused and `VERCEL is not 1…` is logged. Forwarding headers could be forged there, and ignoring them would put every visitor in one shared allowance, so a few people could block everyone.
- **A Vercel request without a valid address:** that request is refused and logged, for the same reason. It is not expected in normal operation.
- **Local development and isolated testing with test keys** (§0.1) use one shared allowance, which is fine on one machine. Forwarding headers are ignored there.
- **Limit:** the app cannot prove that it runs on Vercel. Setting `VERCEL=1` by hand on another host would make forged headers trusted: never do that. Moving to another host needs a code change here first.

**Check during hosted set-up (required):**
1. Vercel → Project → Settings → Environment Variables → **Enable access to System Environment Variables** is on; redeploy after changing it.
2. The function log of the `develop` deployment shows neither `VERCEL is not 1` nor `no trusted visitor address`.
3. From one network, make 6 wrong sign-ins for a test account: the 6th says "Too many attempts". From a second network (for example a phone on mobile data), a sign-in to the same account still works. This proves that visitors are counted separately.
4. Repeat step 3 from the first network while sending a made-up `x-forwarded-for` and `x-vercel-forwarded-for`: it must stay limited.

### 5.2 Sign-in: why the pair, and what remains

Limits are counted before the CAPTCHA is verified (Supabase verifies it later). With a limit per email, anyone could send 5 junk attempts every 15 minutes and keep a person signed out. Counting the source and the email together removes that. A stranger can now block someone only from the same address (shared office, mobile carrier NAT or IPv6 /64).

**The cost:** the app no longer caps guesses on one account across many sources. Each source gets 5 per 15 minutes (480 a day) on one account, so 1,000 addresses could make 480,000 guesses a day. The old limit gave no protection against callers who use the Supabase API directly, because those requests never reach the app (R11).

| Control | What it does | Status |
|---|---|---|
| Supabase CAPTCHA | Every guess needs its own solved challenge, in the app **and** for direct API calls. The main control | **Off until §4.1; required before launch** |
| Supabase Auth limits (§4.2) | 150 sign-ins per 5 min per address as Supabase sees it. App traffic shares Vercel's addresses | On by default |
| Per-IP limit | 10 per 15 min for one source over all accounts | Implemented |
| Password rules at registration | Rule out the weakest passwords | Implemented |
| Multi-factor sign-in for administrators | A guessed password is not enough | Not implemented; recommended |
| Alert on failed sign-ins per account (Supabase Auth logs) | Shows a slow, spread-out attack | To set up (§8) |

A per-account limit that refuses sign-in must not be added back: it is the lockout again.

### 5.3 Password reset: current rule and recommended design (not implemented)

**Current rule, kept on purpose:** 3 requests per hour per email from all sources. It guarantees that nobody receives more than 3 recovery emails an hour through this form. The price is that a stranger can use up the 3 requests with junk tokens, **without any email being sent**, and stop that person from asking for a reset for up to an hour at a time.

Counting source and email together, as for sign-in, would remove the blocking but also the protection: every new source could cause 3 more emails.

**Recommended design (needs approval, and Supabase CAPTCHA on first):**
1. Before calling Supabase: 5 per hour per IP (unchanged) and 3 per hour per IP and email together. Junk attempts then use up only the sender's own allowance.
2. Keep 3 per hour per email, but count only requests that Supabase **accepted**, that is, after it verified the CAPTCHA. Reserve a place before the call and give it back if Supabase refuses the token, in one atomic step each, so that simultaneous requests cannot exceed 3.
3. At that limit, show the same neutral "check your email" answer instead of "Too many attempts".

Blocking someone would then cost 3 solved challenges an hour, and each one has sent that person a real email; the newest link still works until it expires. Both aims are met except for that remainder. While Supabase CAPTCHA is off, junk tokens are accepted, so this design would protect no better than the current rule. It needs a new limiter operation (reserve and give back) and tests for a crash between the two steps, which should leave the place used.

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
| `VERCEL` hidden or not `1` with real keys, or a Vercel request without a valid visitor address (§5.1) | `misconfigured` or guard `unavailable` | same as an Upstash outage | Nothing written |
| Widget failed to load, so no token | guard `captcha_failed` (Supabase not called); notice shown in the form | "Please complete the verification…" | — |

Recovery is automatic when the provider returns. A Vercel rollback to a build without S1/S2 does **not** reopen public submissions (the database gate stays); it would remove the app-level limits on auth forms, which Supabase CAPTCHA and Supabase limits still cover. Any such rollback is a recorded operator decision.

## 7. Accessible form states

Already implemented (`components/auth/ProtectionNotice.tsx`, `components/contact/ContactForm.tsx`, `components/security/TurnstileField.tsx`); design review by Shahim pending.

- One message per state (`features/abuse/messages.ts`), announced through the form's existing `role="status"` / `aria-live="polite"` region and shown as visible text before the form; not colour-only.
- Field values are kept on every refusal; focus is not stolen; the submit button stays operable.
- The widget is placed before the submit button, sized `flexible` (fits 320 px), uses Cloudflare's accessible managed challenge, resets automatically after an error or expiry.
- No message says whether an account exists or which check failed beyond "verification" or "too many attempts".
- If the widget cannot load, or a production build has no sitekey, the form says before submission that it cannot be sent and gives the contact email. In `next dev` without a sitekey nothing is shown.

## 8. Safe logging and monitoring

Logged (server, Vercel function logs): event name + error code/status only.

| Log line | Meaning | Suggested alert |
|---|---|---|
| `Abuse protection is not configured; protected actions are refused: <variable names>` | Start-up misconfiguration | Any occurrence on dev/production |
| `Abuse protection: no trusted visitor address on this Vercel request; refused` | Vercel did not supply a valid address (§5.1) | Any occurrence |
| `Rate limiter request failed status=…` / `…unexpected response` | Upstash outage, auth error or quota exceeded (HTTP 400) | > 5 in 5 min |
| `Turnstile siteverify failed …` / `…rejected the request <error-codes>` | Cloudflare outage or bad secret (`invalid-input-secret`) | > 5 in 5 min; any `invalid-input-secret` |
| `Failed to save contact enquiry SubmissionWriteError code=42501` | Gate key mismatch or rotation mistake | Any occurrence |
| `Sign-in failed …` etc. (existing) | Supabase errors | existing |
| Supabase → Logs → Auth: failed sign-ins for one account | Spread-out password guessing (§5.2) | > 50 per hour for one account |

Never logged: tokens, CAPTCHA responses, IP addresses, emails, form values, Redis keys, gate keys. Upstash only ever stores HMAC digests as keys and counters as values.

Dashboards to watch: Upstash daily commands (expected ≈ 700/day), Turnstile analytics (solve rate), Supabase Auth rate-limit events.

## 9. Email delivery (Resend SMTP for Supabase Auth)

**Finding.** Hosted dev password recovery returned HTTP 500 and the Supabase Auth log showed SMTP **550**: the configured provider only delivers test emails to its authorised recipient (Prokash, PR #44). That is Resend's behaviour for the shared `resend.dev` sender or an unverified domain: such mail is accepted only for the Resend account owner's own address (the Resend API reports it as 403 "You can only send testing emails to your own email address"; through SMTP, Supabase logged 550). Genuine test recipients therefore need a **verified sending domain**.

Facts (29 December 2026): Resend free plan 100 emails/day, 3,000/month, up to 3 verified domains, no card needed. SMTP host `smtp.resend.com`, username `resend`, password = an API key; port 465 (implicit TLS) or 587 (STARTTLS). Supabase with custom SMTP: 30 emails/hour by default.

**Steps (owner; DNS changes need approval):**
1. **Confirm the domain** the studio controls and who manages its DNS. Use a sending **subdomain**, e.g. `auth.<domain>`, so the root domain's mail reputation and records are untouched.
2. Resend (project-owned account) → Domains → Add `auth.<domain>`; region closest to recipients (e.g. `ap-southeast` if offered, otherwise the default).
3. **(approval: DNS)** At the DNS host, add exactly the records Resend shows on the domain's Records tab: DKIM (TXT), and SPF for the bounce subdomain (`send.auth.<domain>`: MX + TXT). If the DNS is on Cloudflare, set these records to **DNS only** (no proxy). Optional afterwards: a DMARC TXT record (`_dmarc.<domain>`), starting with `p=none`.
4. Wait for Resend to show **Verified**.
5. Resend → API Keys → create `supabase-auth-dev` with **Sending access**, restricted to `auth.<domain>`. Copy it straight into Supabase (next step); store it nowhere else.
6. **(approval: Supabase settings)** Supabase dev → Authentication → **SMTP Settings**: enable custom SMTP; sender email `no-reply@auth.<domain>`; sender name `The Future Path Studio (dev)`; host `smtp.resend.com`; port `465`; username `resend`; password = the new key; minimum interval 60 s. Leave the email rate limit at 30/hour.
7. Revoke the old Resend key that is currently configured, once the new one works.
8. Test with genuine team recipients through the **normal** flows: register (confirmation email arrives, link works) and forgot-password (email arrives, reset works). Check Resend → Emails for delivery status, and that nothing went to spam.
9. The email templates' links must point to the dev site URL (Supabase → Authentication → URL Configuration: Site URL = the `develop` hostname; redirect URLs = that hostname's `/auth/confirm`).

## 10. Sources (checked 29 December 2026)

- Turnstile plans: https://developers.cloudflare.com/turnstile/plans/ (Free: 20 widgets, 10 hostnames per widget, unlimited challenges)
- Turnstile server-side validation: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/ (300 s validity, single use, 2,048 characters, idempotency key, error codes)
- Turnstile testing keys: https://developers.cloudflare.com/turnstile/troubleshooting/testing/
- Turnstile CSP: https://developers.cloudflare.com/turnstile/reference/content-security-policy/ (`script-src` and `frame-src https://challenges.cloudflare.com`)
- Upstash pricing: https://upstash.com/docs/redis/overall/pricing (free: 500K commands/month, 250 MB, 1 database; pay-as-you-go $0.20 per 100K, budget cap available)
- Upstash REST API: https://upstash.com/docs/redis/features/restapi (`/multi-exec`, errors with HTTP 400)
- Supabase Auth rate limits: https://supabase.com/docs/guides/auth/rate-limits and IP forwarding: https://supabase.com/docs/guides/auth/rate-limits/ip-forwarding (secret key required)
- Supabase CAPTCHA: https://supabase.com/docs/guides/auth/auth-captcha; endpoint list from the Auth server source (`internal/api/api.go`, not stated in the docs)
- Vercel request headers: https://vercel.com/docs/headers/request-headers (`x-forwarded-for` overwritten by Vercel; `x-vercel-forwarded-for`); system variables: https://vercel.com/docs/environment-variables/system-environment-variables (must be enabled for the project; both checked again 31 December 2026)

Not confirmed: Upstash's HTTP status for "max requests limit exceeded" (treated as any error: fail closed); whether pg_graphql is enabled on the hosted dev project (irrelevant to the gate, see gate doc §4 R3).
- Turnstile hostname management: https://developers.cloudflare.com/turnstile/additional-configuration/hostname-management/ (subdomains included; no wildcards)
- Vercel environment variables and Secret type: https://vercel.com/docs/environment-variables , https://vercel.com/docs/environment-variables/sensitive-environment-variables
- Vercel Deployment Protection: https://vercel.com/docs/deployment-protection ; branch domains: https://vercel.com/docs/domains/working-with-domains/assign-domain-to-a-git-branch
- Upstash limit error: https://upstash.com/docs/redis/troubleshooting/max_requests_limit
- Resend limits: https://resend.com/docs/knowledge-base/account-quotas-and-limits ; resend.dev restriction: https://resend.com/docs/knowledge-base/403-error-resend-dev-domain ; SMTP: https://resend.com/docs/send-with-smtp ; domains: https://resend.com/docs/dashboard/domains/introduction ; API key scopes: https://resend.com/docs/api-reference/api-keys/create-api-key
- Supabase custom SMTP: https://supabase.com/docs/guides/auth/auth-smtp
