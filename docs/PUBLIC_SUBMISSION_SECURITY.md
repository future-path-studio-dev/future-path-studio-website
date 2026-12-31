# Public submission security: the direct database write path

**Status: design approved in principle (29 December 2026) for further local development. Version 2 implemented and security-reviewed locally. NOT applied to any hosted project.**

- The gate is one migration, `supabase/migrations/20261229000000_submission_gate.sql`, so it is enforced the moment it exists. Applying it to hosted dev needs separate written approval (§8 and `docs/HOSTED_DEV_RUNBOOK.md` on the data-contract branch). Production is out of scope.
- Branch: `feature/w6-binaya-abuse-protection` (draft PR; do not merge before review).

Prepared 28–29 December 2026 by Binaya.

## 1. Finding

**Protecting only the Next.js Server Actions with CAPTCHA and rate limits would leave the database write path open.**

| | Fact | Source |
|---|---|---|
| 1 | `anon` and `authenticated` hold column `INSERT` grants on `public.enquiries` and `public.consultation_requests` | `20261127000000_initial_schema.sql` §9 |
| 2 | The `INSERT` RLS policies only require `user_id IS NOT DISTINCT FROM auth.uid()`, plus the source and resource rules | §10 |
| 3 | PostgREST exposes both tables at `/rest/v1/enquiries` and `/rest/v1/consultation_requests` to any caller presenting the project's publishable key | Supabase default |
| 4 | Supabase treats the publishable key as public. It is safe to expose by design, and is not a secret | Supabase docs; `.env.example` |
| 5 | Today the key and project URL appear in **no** browser bundle: a probe build with dummy values found them only in server output. The bypass therefore currently depends on keeping a public key private, which is obscurity, not a control. Any future browser Supabase client, leaked log, preview environment or team member's `.env.local` removes it | Probe build, 29 Dec 2026 |
| 6 | The open grants are **already live on hosted dev**: the initial schema is applied there. Not tested on hosted (out of scope) | DATA_CONTRACT.md §3 |

### Reproduced on a disposable local stack

Setup: PostgreSQL 17.12 + PostgREST 16.8 + a local gateway, with `develop` schema + PR #37 and synthetic data.

| Attempt with the publishable key, no app involved | Before the gate | With the gate |
|---|---|---|
| Anonymous contact enquiry | **201, stored** | 401 `42501` |
| **500 contact enquiries in one request** | **201, 500 rows stored** | 401 `42501` |
| Anonymous booking | **201, stored** | 401 `42501` |
| **200 bookings in one request** | **201, 200 rows stored** | 401 `42501` |
| Signed-in client: contact enquiry | **201, stored** | 403 `42501` |
| **Signed-in client: 100 resource enquiries in one request** | **201, 100 rows stored** | 403 `42501` |
| Forged `user_id` (anon, or another user's id) | 401/403 `42501` | 401/403 `42501` |
| Forged `status` | 401 `42501` | 401 `42501` |
| Guest resource enquiry | 401 `42501` | 401 `42501` |
| Anon read of enquiries | 401 | 401 |

**What already holds.** Identity and integrity were never at risk. Column grants stop a client supplying `user_id`, `status` or `created_at`. Triggers derive the owner from `auth.uid()`, set the initial status, and resolve published services and resources. CHECK constraints bound every length.

**What is open.** Volume: unlimited, CAPTCHA-free, rate-limit-free writes, including bulk inserts. The admin inbox can be flooded and the database filled.

**Related small finding.** `consultation_requests.service_id` is nullable, so a direct caller could store bookings with no service; the app always requires one. The gate closes this path too, because only the app can submit. A `NOT NULL` change is a separate schema decision.

### Other write paths reviewed

| Path | Direct REST possible? | Risk | Action |
|---|---|---|---|
| `/auth/v1` sign-in, sign-up, recovery, resend, OTP | **Yes** (publishable key), so the app's Turnstile and Upstash checks on these forms are **bypassable** | Without Supabase-native CAPTCHA a bot can register, guess passwords and trigger recovery emails directly. Direct callers do hit Supabase's per-IP limits with their own IP | **Supabase CAPTCHA is mandatory** (§6). The app forwards the token and never verifies it itself |
| `saved_resources` insert/delete, `profiles` update | Yes, signed-in users, own rows only | Bounded: unique (user, resource), only 3 profile columns, own rows | No change |
| `services`, `resources` writes | Granted to `authenticated`, RLS admin-only | None for non-admins | No change |
| `enquiries.status`, `consultation_requests.status` update | Granted to `authenticated`, RLS admin-only | None for non-admins | No change |

## 2. Options considered

| Option | Stops the bypass? | Privilege | Identity | Cost / operations | Verdict |
|---|---|---|---|---|---|
| A. App-only CAPTCHA + rate limit | **No**: reproduced above | — | — | — | Insufficient |
| B. Revoke anon INSERT; the server writes with the service-role or secret key | Yes | **Bypasses RLS on every table**: one leaked key exposes all data | The app must pass the user id as a parameter | Low | Rejected (broad privilege) |
| C. Dedicated Postgres login role over a pooled direct connection | Yes | Narrow (INSERT on two tables) | The app must pass the user id; triggers need rewriting | A DB password on Vercel, connection pooling in serverless, a new driver dependency | Viable, heavier |
| D. Supabase Edge Function holding a secret key | Yes | Secret key in another runtime | Re-implemented | A second runtime to deploy and monitor | Rejected |
| E. Database-only throttling (count recent rows) | Partly | — | — | Low | Defence in depth only: no CAPTCHA, and a global cap lets an attacker block real visitors |
| **F. Signed submission gate (recommended)** | **Yes**: verified | **No new API privilege.** One HMAC key whose only power is "submit one row within 60 s" | **Unchanged**: `auth.uid()` from the visitor's own session | Free. One secret, held by Vercel and the database. No new dependency | **Recommended** |

## 3. Design (version 2)

```
Browser ──form + Turnstile token──▶ Server Action
                                     │ 1 validate input
                                     │ 2 guardAction(): rate limits (Upstash) → CAPTCHA (Turnstile siteverify)
                                     │   → SubmissionPermit (single use, for this action only)
                                     ▼
                         gatedWrites.submitX(cookie client, permit, values)
                                     │ 3 subject = getClaims().sub ?? "anon"   (same client as the RPC)
                                     │ 4 token = permit.mint({subject, payload: exact RPC values})
                                     ▼
   PostgREST ──as anon/authenticated──▶ public.submit_X(p_gate, …)        SECURITY INVOKER
                                          ├ private.consume_submission_gate()  SECURITY DEFINER
                                          │   format, action, expiry ≤ 120 s, active key,
                                          │   HMAC over (…, auth.uid()|anon, digest(values)),
                                          │   single-use nonce  → records {nonce, subject, digest, xact}
                                          └ INSERT one row as the caller
                                               BEFORE triggers (owner, status, time, published checks)
                                               RLS WITH CHECK … AND private.claim_submission_gate(action, id, <row values>)
                                                   gate consumed in THIS transaction, by THIS identity,
                                                   for THESE values, not yet used by another row
```

**Token:** `v2.<key_id>.<action>.<expires_unix>.<nonce_uuid>.<hmac_sha256_hex>`. The MAC covers `v2|key_id|action|expires|nonce|subject|sha256(payload)`. Neither the subject nor the values are in the token; the database recomputes both. The token carries no personal data and never reaches the browser.

**Payload digest:** each value length-prefixed (`<utf8 bytes>:<value>`, NULL → `~`), joined with `|`, SHA-256. Identical in `gateToken.ts` and `private.submission_payload_digest()`; the integration test compares them on ASCII, NULL, empty, separator and multi-byte values.

### Files

| File | Role |
|---|---|
| `supabase/migrations/20261229000000_submission_gate.sql` | Schema `private` (not API-exposed), key and nonce tables (no grants to any API role), digest/consume/claim/key functions, three `submit_*` RPCs, gated INSERT policies |
| `supabase/rollback/20261229000000_submission_gate_close.sql` | Emergency rollback that **closes** public inserts (never reopens) |
| `supabase/verification/submission_gate.test.sql` | 76 checks |
| `features/submissions/gateToken.ts` | v2 token, payload digest, key parsing |
| `features/submissions/permit.ts` | Single-use `SubmissionPermit` (only `guardAction` creates them; look-alikes are refused) |
| `features/submissions/gatedWrites.ts` | `submitContactEnquiry`, `submitConsultationRequest`, `submitResourceEnquiry`: the only write path for the stores |
| `features/abuse/guard.ts` | Issues the permit after rate limit + CAPTCHA; refuses gated actions when no gate key is configured |

### Integration boundaries (who changes what)

| Owner | Change | Interface |
|---|---|---|
| Binaya | Everything above; `submitEnquiry` (contact) passes `guard.permit` to the store | — |
| Prokash (PR #40) | Stores call the gated writes instead of `.from(...).insert(...)`; `save(record, permit)` | `EnquiryStore.save(record, permit)`; same shape for consultation and resource stores |
| Utsab | `submitConsultation`: `guardAction("booking", { captchaToken })`, pass `guard.permit` to the store, `errorSummary` logging; booking `TurnstileField` | `GuardResult` |
| Prokash / Utsab | `requestResourceEnquiry`: verified user first, `guardAction("resource_enquiry", { userId, captchaToken })` | `GuardResult` |
| Shahim | Widget placement and the three refusal states (design review) | `TurnstileField`, `protectionMessages` |

## 4. Security review (29 December 2026)

Reviewed: the v1 proof of concept (SQL and TypeScript), every path that can insert into the two tables, and the Supabase Auth endpoints. Every finding below was reproduced or demonstrated locally first, then fixed and covered by a test that fails when the fix is removed (mutation check).

| # | Finding in v1 | Severity | Fix in v2 | Test |
|---|---|---|---|---|
| R1 | Token not bound to the submitted values: a token for message A could submit message B | Medium | MAC covers `sha256(payload)`, recomputed by the database from the RPC arguments | gate suite §4 (subject, email, date, NULL→"" tampering) |
| R2 | Token not bound to identity: a token minted for one visitor worked for any caller | Medium | MAC covers `subject` = `auth.uid()` or `anon`, recomputed by the database from the verified JWT (never a parameter); the app reads it from the same client that runs the RPC | gate suite §4; integration "anon token, signed-in caller" |
| R3 | One consumed gate opened the table for **every** insert in that transaction (e.g. a multi-mutation GraphQL request, or any future RPC bug could add rows) | Medium | Policies call `claim_submission_gate(action, id, <row values>)`: one gate authorises exactly one row, with the signed values, by the same identity | gate suite §6 (direct, bulk, other values, other identity, second use) |
| R4 | MAC compared with `<>` (timing side channel, theoretical over the network) | Low | Compare `digest(expected)` with `digest(given)` | format/forgery checks |
| R5 | `REVOKE … FROM PUBLIC` only: hosted default privileges grant EXECUTE on new `public` functions to `anon`, `authenticated` and `service_role` directly, so `submit_resource_enquiry` would have been executable by `anon`, and `service_role` could read the key table | Low | Explicit `REVOKE ALL … FROM PUBLIC, anon, authenticated, service_role` on every gate object, then exact grants | gate suite §1 (exact EXECUTE inventory under hosted **and** legacy defaults) |
| R6 | Missing gate key → `guardAction` still returned "allowed", so the store would attempt an insert that the database then refuses with a generic error | Low | Gated actions return `unavailable` when no gate key is configured ("We can't accept the form right now") | `guard.test.ts` |
| R7 | Rollback restored the original permissive policies, silently reopening unrestricted public writes | High (process) | Rollback **closes** inserts (drops the public INSERT policies, asserts none remain). Reopening needs its own reviewed migration | rollback probe (§7) |
| R8 | Booking without a service possible through the RPC (`service_id` is nullable) | Low | RPC refuses NULL service (22023) | gate suite §5 |
| R9 | Keys provisioned with an `INSERT … VALUES (…secret…)` would put the secret in query text (logs, history) | Low | `private.create_submission_gate_key(id)` generates the key inside the database and returns it once; owner only | gate suite §9 |
| R10 | Upstash limiter used `PEXPIRE … NX` (Redis 7), not documented by Upstash; if unsupported, the whole transaction is discarded and **every** protected action is refused | Medium (availability) | `SET key 0 PX <window> NX` + `INCR` + `PTTL` (Redis ≥ 2.6.12) | `providers.test.ts` |
| R11 | Supabase Auth endpoints are callable directly with the publishable key: app-level CAPTCHA/limits on login, registration and recovery are bypassable | High (if Supabase CAPTCHA stays off) | Supabase-native CAPTCHA mandatory before launch (§6); the app passes the token on and **never** verifies it (Turnstile tokens are single use) | `guard.test.ts` "passes the token on… without verifying"; hosted smoke check in §8 |
| R12 | Resource enquiry subject and message not bound: the trigger fills them only when empty, so a direct insert after consuming a valid resource gate could store custom text (found 29 December 2026, before approval) | Low | The resource branch of the INSERT policy requires exactly the trigger-derived subject and message (`DATA_CONTRACT.md` §8: the server sends only the slug). Custom text is refused (42501), not silently replaced; the dialog behaviour is unchanged | gate suite §6 (custom message, custom subject, default subject + altered message refused; blank text → defaults accepted once); RLS suites (by-id and widened-grant cases) |
| R13 | Cloudflare test keys (always pass) were accepted on Vercel Preview, a publicly reachable environment that shares the hosted dev Supabase project | Medium (config) | Test keys are refused by default and need an explicit local-only opt-in; Vercel always refuses them (`PROVIDER_CONFIGURATION.md` §0.1). Strengthened 31 December 2026: the first fix relied on Vercel's variables being visible | `guard.test.ts`, `providers.test.ts` |
| R14 | Login, registration and forgot-password accepted a request with **no** CAPTCHA token (found 31 December 2026) | Medium while Supabase CAPTCHA is off | The guard refuses a missing or malformed token before calling Supabase. Only Supabase can tell whether a token is genuine, so R11 still applies | `authCaptcha.test.ts`, `guard.test.ts` |
| R15 | A missing sitekey was not reported: the server enforced, but the form had no widget and could not work (found 31 December 2026) | Low (availability) | The sitekey is part of the required configuration, checked as built; the form says when the security check is not available | `guard.test.ts` |
| R16 | The sign-in limit per email was shared by all sources and counted before the CAPTCHA was verified, so a stranger could keep a person signed out with junk attempts (found 31 December 2026) | Medium (availability) | Counted per source and email together; the per-IP limit is unchanged. Remaining spread-out guessing: `PROVIDER_CONFIGURATION.md` §5.2. The same weakness stays, on purpose, for password-reset requests (§5.3 there) | `guard.test.ts`, `providers.test.ts` |
| R17 | With Vercel's system variables hidden, or without a valid address header, all visitors shared one "unknown" allowance and a few could block everyone (found 31 December 2026) | Low (needs a wrong setting) | Real keys without `VERCEL=1` are refused; a Vercel request without a valid address is refused (`PROVIDER_CONFIGURATION.md` §5.1) | `guard.test.ts`, `providers.test.ts` |
| R18 | Each IPv6 address had its own allowance, although one subscriber controls a whole /64 (found 31 December 2026) | Medium once R16 is fixed | IPv6 is counted by /64 in every per-IP limit; IPv4-mapped addresses count as IPv4 | `guard.test.ts`, `providers.test.ts` |

**Verified as correct (no change needed):**

- **Cryptography.** HMAC-SHA-256 with a 32-byte random key; random v4 nonce; 60 s lifetime minted, ≤ 120 s accepted (clock skew); v1, uppercase, truncated, altered or oversized tokens refused; one generic `42501 Submission not authorised` for every failure.
- **Single use and concurrency.** Nonce primary key with `ON CONFLICT DO NOTHING`. A concurrent replay blocks on the first transaction's uncommitted row: if it commits, the replay is refused; if it rolls back, nothing was used. 20 simultaneous calls with one token → exactly 1 row.
- **Atomicity.** Consume and insert run in the RPC's single transaction. A failed insert (CHECK, trigger, RLS) rolls back the consumption, so the server may retry with a new permit and no half-state exists.
- **SECURITY DEFINER hygiene.** Only `consume` and `claim` are DEFINER, both owned by `postgres`, `search_path = ''`, schema-qualified calls, no dynamic SQL, generic errors. The RPCs are INVOKER, so `current_user` is `anon`/`authenticated` and the existing triggers keep deriving owner, status and time.
- **No client-controlled proof.** Authorisation comes from the server-held key and from `auth.uid()` (set by PostgREST from a verified JWT). No header, session setting, `request.*` value or metadata is trusted.
- **RLS, identity, triggers, admin.** Unchanged except the INSERT policies of the two tables. 141/141 (`rls_policies`) and 97/95 (`rls_gap`, hosted/legacy) pass, including client isolation, admin access, status restrictions and the widened-grant trigger defence.
- **Secrets and logs.** The key exists only in Vercel (server-only variable) and `private.submission_gate_keys` (no API role can read it, not even `service_role`). Logs carry error codes only (`SubmissionWriteError code=42501`); tokens, values, IPs and emails are never logged; the token contains no personal data.

**Residual risks (accepted, documented):**

- **Resource enquiries** (R12 fixed): slug, identity, subject and message are all fixed by the database; only the slug comes from the caller.
- The gate limits **who** can write and **how often per token**, not how many tokens the server mints: volume control remains the rate limiter's job (§5 of the provider guide). If Upstash is down, public forms are refused (fail closed, approved).
- Key compromise (Vercel environment leak) allows one-row-per-token writes as anon until the key is rotated (§6). It does not allow reads, other tables, other identities or status changes.

## 5. Configuration

See `docs/PROVIDER_CONFIGURATION.md` for every variable, per environment.

| Variable | Where | Value |
|---|---|---|
| `SUBMISSION_GATE_KEY_ID` | Vercel (server) | `[a-z0-9]{1,16}`, e.g. `dev1` |
| `SUBMISSION_GATE_KEY` | Vercel (server, sensitive) | 64 hex characters returned once by `SELECT private.create_submission_gate_key('dev1');` |

## 6. Key provisioning and rotation

1. **Provision** (dashboard owner, SQL editor as `postgres`): `SELECT private.create_submission_gate_key('dev1');`. Copy the result straight into the Vercel variable `SUBMISSION_GATE_KEY` (sensitive) with `SUBMISSION_GATE_KEY_ID=dev1`. Do not paste it anywhere else.
2. **Rotate** without downtime: create `dev2` (both keys active) → update Vercel to `dev2` and redeploy → after at least 2 minutes (token lifetime + skew), `UPDATE private.submission_gate_keys SET active = false WHERE key_id = 'dev1';`.
3. **Compromise:** deactivate the key immediately (public forms then fail closed until the new key is deployed), then rotate.
4. Each environment (dev, production) has its own key. Preview deployments use the dev key and the dev project only, with the real dev Turnstile widget (never test keys; see `PROVIDER_CONFIGURATION.md`).

## 7. Rollback (tested locally)

| Situation | Action | Effect |
|---|---|---|
| App defect | Roll back the Vercel deployment | Gate stays enforced; an older build that inserts directly is refused → forms show an error. Never reopens writes |
| Gate defect (legitimate submissions refused) | `supabase/rollback/20261229000000_submission_gate_close.sql`, with written approval | Public INSERT policies removed → **all** public inserts refused (RPCs too) until a fixed migration is applied |
| Reopening direct writes | Not provided | Needs its own reviewed migration and written approval |

Local evidence: enforced (RPC accepted, direct refused) → after rollback (RPC **and** direct refused, 0 public INSERT policies) → migration re-applied (RPC accepted, direct refused). The migration is idempotent (applied three times without error).

## 8. Rollout order (development project first; production needs separate approval)

Public submissions are not live today: on `develop` every store returns `null` and the forms report "unavailable". The order below keeps it that way until the database gate is enforced.

1. Approvals: hosted migration, providers, SMTP (separate requests).
2. **Database first:** apply `20261229000000_submission_gate.sql` to dev (runbook). The gate is enforced immediately; no public form writes yet, so nothing breaks.
3. Provision the gate key (§6) and the provider variables in Vercel (Preview + dev).
4. Merge the app: this branch, then PR #40 rebased onto the gated writes, then the booking and resource-enquiry guards. Only now can public forms write, and only through the gate.
5. Turn on Supabase CAPTCHA (after the auth forms that send tokens are deployed).
6. Hosted checks: direct REST insert → 401/403 `42501`; direct `/auth/v1/signup` without `captcha_token` → 400 "captcha protection"; form submissions succeed once each; replays refused.

**Never:** deploy store code that inserts directly (PR #40 as it stands) to an environment where the gate is not yet enforced and the forms are public.

## 9. Verification (29 December 2026, local and disposable only)

| Suite | Result |
|---|---|
| `submission_gate.test.sql` | 86/86 (hosted and legacy default privileges) |
| Mutation check (6 deliberate faults, incl. removing the R12 policy lines: claim ignores payload, claim allows reuse, consume ignores subject, no expiry bound, digest without length prefix) | 6/6 caught |
| `rls_policies.test.sql` | 141/141 (was 127; 35 former direct-insert checks converted, 14 added) |
| `rls_gap.test.sql` | 97/97 hosted, 95/95 legacy |
| Integration: real supabase-js → PostgREST 16.8 → PostgreSQL 17.12, real `gatedWrites.ts` | 8/8, including digest agreement and 20-way concurrent replay (1 stored, 19 refused) |
| Rollback probe | closes, does not reopen; re-apply restores |
| Unit (Vitest) | see branch report |

**Re-run on 31 December 2026** with the R13–R15 changes (no migration changed; local and disposable only):

| Suite | Result |
|---|---|
| `submission_gate`, `rls_policies`, `rls_gap` on PostgreSQL 17.12 | 86, 141 and 97 (hosted) / 95 (legacy); all pass |
| Direct REST attacks through PostgREST 16.8: single and bulk inserts, missing, forged, tampered, expired and replayed tokens | 19/19 refused or accepted as expected; 20 simultaneous replays stored 1 row |
| This branch: Vitest, Playwright (Chromium desktop and mobile) | 275, 98 passed |
| With PR #50, the local CSP checkpoint `1388520` and `develop` `42db2f5` (disposable worktree) | Vitest 281; Playwright 130 in Chromium, 195 in Firefox and WebKit |
| Same combination, production build over local HTTPS, real Turnstile widget with test keys, fake Auth and Upstash, contact writes to the real gated database (contact store stand-in) | 239/239, including 21 refused or limited configurations and failures |
| Mutation check of the new configuration and guard rules | 9/9 caught |

**Re-run on 31 December 2026** with the R16–R18 rate-limit changes (no migration changed; local and disposable only):

| Suite | Result |
|---|---|
| The three SQL suites, and the direct REST attacks | same counts as above, all pass |
| This branch: Vitest, Playwright (Chromium desktop and mobile) | 286, 98 passed |
| With PR #50, the CSP checkpoint `1388520` and `develop` `42db2f5` | Vitest 292; Playwright 130 in Chromium, 195 in Firefox and WebKit |
| Production build over local HTTPS, as above | 239/239. In one earlier run Cloudflare's widget gave no token in mobile WebKit; three repeats passed, cause not confirmed |
| Simulated Vercel edge: real-looking keys, `VERCEL=1`, address headers overwritten by a local proxy, stubbed widget and siteverify, counting fake Redis | 28/28: other sources unaffected, made-up headers ignored, missing address or hidden `VERCEL` refused |
| Mutation check of the new rate-limit and address rules | 11/11 caught |

## 10. Remaining limitations

- Nothing verified on hosted Supabase, Vercel or real Turnstile/Upstash accounts.
- Local Auth is a fake issuing real JWTs; `getClaims()` against hosted asymmetric JWT keys is untested.
- pg_graphql behaviour was not exercised (not installed locally); the claim design makes the entry point irrelevant, and the SQL suite covers the multi-statement case.
