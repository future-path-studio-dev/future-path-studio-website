# Public submission security: the direct database write path

**Status: investigation complete; recommended design implemented as a LOCAL proof of concept, awaiting approval.**

- Nothing here has been applied to any hosted Supabase project.
- The two proposed migrations live in `supabase/proposals/`, not in `supabase/migrations/`, so `supabase db push` cannot apply them by accident.
- Branch: `feature/w6-binaya-abuse-protection`, local only.

Prepared 29 December 2026 by Binaya.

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
| `/auth/v1` sign-in, sign-up, recovery | Yes (publishable key) | Direct callers hit Supabase **with their own IP**, so Supabase's per-IP limits apply to them. Turning on Supabase CAPTCHA protects this path directly | Covered by S1 (Supabase verifies) |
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

## 3. Recommended design: signed submission gate

```
Browser ──form──▶ Server Action ──(1) validate
                               ──(2) rate limit (Upstash)          features/abuse/guard.ts
                               ──(3) CAPTCHA (Turnstile siteverify)
                               ──(4) mint gate token (HMAC, 60 s)  features/submissions/gateToken.ts
                               ──(5) supabase.rpc('submit_…', { p_gate, …fields })   visitor's cookie client
                                         │
                       PostgreSQL, ONE transaction, as anon / authenticated
                         submit_…()            SECURITY INVOKER
                           private.consume_submission_gate()   SECURITY DEFINER: signature, action,
                                                               expiry ≤ 120 s, single-use nonce
                           INSERT … (existing triggers, grants, CHECKs, RLS unchanged)
                             RLS INSERT policy: … AND private.submission_gate_open('<action>')
```

**Token.** `v1.<key_id>.<action>.<expires_unix>.<nonce_uuid>.<hmac_sha256_hex>`.
- It is minted only after CAPTCHA and the rate limit pass, and never sent to the browser.
- The database refuses a token that is:
  - expired, or valid for longer than 120 s;
  - signed with an unknown or inactive key;
  - minted for another action;
  - a replay (the nonce primary key already exists).
- All refusals give the same `42501 Submission not authorised`.

**Why direct inserts fail.**
- `private.submission_gate_open(action)` is true only inside the transaction that consumed a gate for that action, matched by `pg_current_xact_id_if_assigned()`.
- Every REST request is its own transaction, so a plain `POST /rest/v1/enquiries` never has a consumed gate.
- A contact gate does not open the booking table.

**What stays exactly as it is.**
- The tables' column grants.
- All triggers: owner from `auth.uid()`, initial status, published service and resource checks, resource enquiry enrichment.
- All CHECK constraints.
- SELECT and UPDATE policies: clients read their own rows, and only admins read everything and change status.
- The anon/authenticated split: guests cannot execute `submit_resource_enquiry`.
- **No service-role or secret key.**

**Identity cannot be forged.**
- The RPCs have no `user_id`, `status` or `created_at` parameter (an extra `p_user_id` gives `PGRST202`, no such function).
- The insert runs as the caller, so the triggers take the owner from the session JWT, as today.

### Files

| File | Purpose |
|---|---|
| `supabase/proposals/20261229000000_submission_gate_objects.sql` | Part A, which changes no behaviour: `private` schema (not exposed), key and nonce tables (no API grants), the two gate functions, three RPCs |
| `supabase/proposals/20261229000001_submission_gate_enforce.sql` | Part B: adds the gate condition to the two INSERT policies |
| `supabase/proposals/submission_gate_rollback.sql` | Restores the original policies; optionally drops part A |
| `supabase/verification/submission_gate.test.sql` | 40 SQL checks (privileges, direct inserts refused, every invalid-token case, valid submissions, identity, reads and admin updates unchanged) |
| `features/submissions/gateToken.ts` | Mints tokens; `readGateKey()` validates `SUBMISSION_GATE_KEY_ID` / `SUBMISSION_GATE_KEY` |
| `features/abuse/*` | Guard, providers, config (S1/S2); `guardAction()` returns the gate when configured |

### Integration boundaries (who changes what after approval)

| Owner | Change |
|---|---|
| **Binaya** | Approve and promote both proposals into `supabase/migrations/` in a dedicated PR. Update `supabase/verification/rls_policies.test.sql`: its 35 direct-insert expectations, all listed by the local run, move to the RPCs. Add the key provisioning runbook. Wire `guardAction("contact")` (done in this branch) |
| **Prokash** (PR #40 stores) | `features/enquiries/store.ts`, `features/consultations/store.ts` and `features/resources/enquiryStore.ts` call `supabase.rpc('submit_contact_enquiry' \| 'submit_consultation_request' \| 'submit_resource_enquiry', { p_gate, … })` instead of `.from(...).insert(...)`. Each store's `save()` takes the gate token from the guard result (`guard.gate`). Map `42501` to "unavailable" and `22023` as today |
| **Utsab** (`submitConsultation.ts`) | Call `guardAction("booking", { captchaToken: formData.get(CAPTCHA_FIELD) })` after validation and before the store. Show the three new results (`rate_limited`, `captcha_failed`, `protection_unavailable`). Add `<TurnstileField action="booking" resetSignal={result} />` to `BookingForm` |
| **Prokash** (`requestResourceEnquiry.ts`, after `62a990d`) | `guardAction("resource_enquiry", { userId: user.id, captchaToken })` after the session check |
| **Shahim** | Design review of the widget placement and the three refusal messages (`features/abuse/messages.ts`) |

## 4. Configuration

| Name | Where | Notes |
|---|---|---|
| `SUBMISSION_GATE_KEY_ID` | Vercel (Production, Preview), server only | `[a-z0-9]{1,16}`, e.g. `k202701` |
| `SUBMISSION_GATE_KEY` | Vercel, server only, **secret** | Hex, ≥ 32 random bytes. The same bytes go into `private.submission_gate_keys` in that environment's database, inserted by hand in the SQL editor and never in a migration |

Plus the S1/S2 variables in `.env.example`.

**Provisioning, per environment (dev first).**
1. Generate 32 random bytes.
2. Insert them in the SQL editor: `INSERT INTO private.submission_gate_keys (key_id, secret) VALUES ('<id>', decode('<hex>', 'hex'))`.
3. Set the same values in Vercel.

Nobody pastes the key into chat, tickets or docs.

**Rotation.**
1. Insert a new active key.
2. Deploy with the new id and key.
3. After ten minutes, `UPDATE … SET active = false` on the old one.

## 5. Rollout order (development project first; production only with separate approval)

1. Approve this design and the S1/S2 providers.
2. Apply **part A**. There is no behaviour change, and the 127-test RLS suite still passes except for the one function-inventory check, which gains the three RPCs.
3. Provision the gate key (database + Vercel).
4. Deploy the app version that calls the RPCs (Prokash's stores) with the guard on.
5. Apply **part B**. Direct inserts are refused from now on.
6. Run the hosted smoke test: submit each form once, try a direct REST insert (expect `42501`), and check admin reads.

**Rollback.**
- `submission_gate_rollback.sql` step 1 restores the original policies at once; the RPCs keep working.
- Part A can stay, or be dropped once nothing calls the RPCs.

## 6. Verification (29 December 2026, local and disposable only)

**Database:**
- `submission_gate.test.sql`: **40/40**.
- RLS suite (127) with the gate applied:
  - part A: 126/127 (the function inventory, expected);
  - part B: 92/127. Every one of the 35 failures is a direct insert, or a read or update of a row that a direct insert should have created. No protection weakened.

**HTTP:**
- Reproduction script, enforced gate: 11/11 bypass attempts refused.
- RPC script: 16/16 (valid, replay, wrong action, expired, lifetime > 120 s, wrong key, unknown key, malformed, missing, CHECK, unknown service, guest resource RPC, client resource and contact, extra `p_user_id`).
- supabase-js integration with the real `gateToken.ts`: 5/5.

**Not verified:** hosted Supabase, specifically that `private` is not in its exposed schemas, `extensions.hmac` availability and the `postgres` role's ownership. These checks are in the hosted runbook preflight.

## 7. Remaining limitations

- An attacker who obtains `SUBMISSION_GATE_KEY` can submit without CAPTCHA or rate limits: the same exposure as today. They can read nothing and change nothing else. Keep it server-only and rotate it on suspicion.
- The rate limit protects per visitor. A distributed botnet that solves CAPTCHAs still produces volume. That is accepted residual risk, and monitoring (row counts per hour) is recommended.
- Turnstile reuse detection is eventually consistent. Gate nonces are strictly single use in the database.
