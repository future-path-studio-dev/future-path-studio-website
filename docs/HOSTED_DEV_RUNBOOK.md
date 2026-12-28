# Hosted development database: migration, seed and smoke-test runbook

**Status: PREPARED, NOT EXECUTED.**
- Nothing in this runbook has been run against any hosted project.
- **Target: the development project only (`future-path-studio-dev`). Production is out of scope.** Production needs its own written approval and its own run of this runbook.

Prepared 29 December 2026 by Binaya.

**Roles:**

| Role | Who |
|---|---|
| Operator (runs the commands) | Binaya |
| Reviewer (watches, checks each gate) | Regan |
| Approver | Project lead / client |
| Dashboard owner (backups, settings) | Named in the approval |

**Rule:** stop at any gate that does not match, and record what was seen. Do not improvise fixes on the hosted database.

## 0. Approvals required (written, in the team channel or issue)

| # | Approval | Covers |
|---|---|---|
| A1 | Migration | Applying `20261221000000_reconcile_resource_content_fields.sql` (PR #37, merged into `develop`) to dev |
| A2 | Seed, **separate** | Running `supabase/seed/catalogue.dev.sql` once on dev |
| A3 | Hosted auth smoke test | Creating two synthetic accounts on dev and promoting one to admin with trusted SQL |
| A4 (later) | Submission gate, featured function | Separate runbooks after their PRs are approved. Not covered here |

## 1. Exact target verification (read-only)

1. Work from a clean checkout of `develop` at the merge commit of PR #37. Record the hash.
2. Run `supabase --version` and record it. Use the version pinned by the team, if any.
3. Run `supabase projects list` and identify the **dev** project ref by name. Write the ref in the run log as the first characters only (for example `abcd…`).
4. Link the checkout to that project: `supabase link --project-ref <dev-ref>`.
5. Then **confirm** the link:
   - `cat supabase/.temp/project-ref` shows the dev ref;
   - in the dashboard, Project Settings → General, the name is the dev project.

   **Gate 1:** both show the dev project. If either shows production or anything else, stop.
6. Never put the database password or keys on the command line where shell history keeps them. Use the CLI prompt or an environment variable set for the session only.

## 2. Backup and recovery point (before any change)

1. **Plan check.** Point-in-time recovery and downloadable daily backups depend on the Supabase plan. The dashboard owner confirms what is available for dev under Database → Backups, and records it.
2. **Always take a logical dump to an encrypted, team-only location.** Never commit it to the repository:
   - `supabase db dump --linked -f dev-schema-<date>.sql` (schema);
   - `supabase db dump --linked --data-only -f dev-data-<date>.sql` (data; it contains personal data, so handle it accordingly).
3. **Gate 2:** both dump files exist and are non-empty, and the plan's backup status is recorded.

## 3. Read-only schema preflight

Run each query with `supabase db query --read-only --linked "<SQL>"`, or in the SQL editor with a read-only role. Expected results come from DATA_CONTRACT.md §3, verified locally on 28 December 2026.

| # | Check | Command / SQL | Expected |
|---|---|---|---|
| P1 | Privilege snapshot | `supabase db query --read-only --linked -f supabase/verification/privilege_snapshot.sql > before.json` | Saved. Compare it with §3 of the contract |
| P2 | Resource columns present (PR #34's manual change) | `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema='public' AND table_name='resources' AND column_name IN ('meta','featured','sections','preview_slot') ORDER BY 1` | 4 rows, types and defaults as in the migration's spec table |
| P3 | Indexes | `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='resources'` | Includes `resources_one_featured_idx` and `resources_published_created_at_idx` with the expected definitions, or they are absent (the migration then creates them) |
| P4 | Featured count | `SELECT count(*) FROM public.resources WHERE featured` | 0 or 1 |
| P5 | Row counts and checksum | `SELECT (SELECT count(*) FROM public.services) s, (SELECT count(*) FROM public.resources) r, (SELECT count(*) FROM public.profiles) p, (SELECT count(*) FROM public.enquiries) e, (SELECT count(*) FROM public.consultation_requests) c, (SELECT count(*) FROM public.saved_resources) sr` and `SELECT md5(string_agg(row_to_json(x)::text, ',' ORDER BY id)) FROM public.resources x` | Recorded (PR #44 reported 0 published services and 7 resources) |
| P6 | Exposed API schemas | Dashboard → Settings → API → Exposed schemas | `public` (and `graphql_public`) only. Needed later by the submission gate |
| P7 | Extensions | `SELECT extname, extnamespace::regnamespace FROM pg_extension WHERE extname='pgcrypto'` | `pgcrypto`, `extensions`. Needed later by the submission gate; not by this migration |

**Gate 3:** P2–P4 match one of the two states the migration handles ("already matches" or "missing, will be added"). If a column exists with a different type or default, the migration aborts by design. Stop and report.

## 4. Migration history comparison

1. Run `supabase migration list --linked`.
2. **Expected:**
   - `20261127000000` is applied on both local and remote;
   - `20261221000000` is local only;
   - there are no remote-only migrations.
3. **Gate 4:** if the remote has a migration the repository does not, or `20261127000000` is missing remotely, stop. Someone changed dev outside the repository, and that must be reconciled first.

## 5. Dry run

1. Run `supabase db push --linked --dry-run`.
2. **Gate 5:** the plan lists exactly one migration, `20261221000000_reconcile_resource_content_fields.sql`, and nothing else (no seed, no other file).

## 6. Apply (needs A1)

1. Run `supabase db push --linked`.
2. **Expected notices**, matching the local hosted-like run on 28 December 2026:
   - 4 × "column … already matches";
   - 2 × "index … already matches";
   - no `ERROR`.

   On a project without the manual change, expect the "added" or "created" variants instead.
3. Any `EXCEPTION` aborts the whole migration in its transaction: nothing changes. Record the message and stop.

## 7. Post-migration verification (read-only)

1. Repeat P1 → `after.json`, then `diff before.json after.json`.
   - **Expected:** identical in all nine sections.
   - The migration grants nothing and creates no policy or function.
2. Repeat P5. **Expected:** identical counts and an identical resource checksum. The migration never updates rows.
3. Run `supabase migration list --linked`. `20261221000000` now shows as applied on remote.
4. **Anonymous REST reads,** read-only, with the dev publishable key from the dashboard (do not paste it into logs):
   - `GET /rest/v1/resources?select=slug&is_published=eq.true` returns 200 with the published slugs;
   - `GET /rest/v1/enquiries?select=id` returns 401 or 403;
   - `GET /rest/v1/profiles?select=id` returns 401 or 403, or an empty list.
5. **Gate 7:** all as expected. Record the results, with no keys, ids or emails, in DATA_CONTRACT.md §3 under "hosted dev".

**Write tests on hosted dev** (direct REST insert attempts and similar) are **not** part of this runbook. They need explicit approval, and the submission gate work covers them later.

## 8. Rollback and recovery

| Situation | Action |
|---|---|
| Migration raised an exception | Nothing changed (transactional). Investigate locally with a copy of the hosted schema dump |
| Migration applied, but the snapshot or checksum differs unexpectedly | Stop all further steps and inform the approver. The migration only adds missing columns or indexes, so the realistic difference is an added index or column. Remove it with a reviewed, written SQL statement (`DROP INDEX IF EXISTS …`, `ALTER TABLE … DROP COLUMN IF EXISTS …`), applied as a new forward migration, never by editing history |
| Data damaged (not expected: no row is updated) | Restore from the plan's backup or PITR, or restore the affected tables from the §2 data dump, with the dashboard owner |
| Migration history out of step | `supabase migration repair` only with Regan's review, after recording the before and after `migration list` |

## 9. Seed (separate approval A2)

1. Read `supabase/seed/catalogue.dev.sql` again. It is insert-only, reports differences, and aborts on a featured conflict.
2. Run it once, through the SQL editor or `psql` against the linked dev database, as the `postgres` role.
3. **Expected:**
   - `services: 6 inserted, 0 already present`;
   - `resources: 0 inserted, 7 already present`;
   - possibly "resource … differs from the candidate seed in: …" notices. Those rows are left unchanged; record the field names.
4. Run it **again**. Expect `services: 0 inserted, 6 already present` and `resources: 0 inserted, 7 already present`.
5. `GET /rest/v1/services?select=slug&is_published=eq.true` returns the 6 slugs.
6. **Seed rollback,** if the client rejects the seeded copy:
   - `DELETE FROM public.services WHERE slug IN (<the 6 seeded slugs>) AND created_at >= '<seed start time>'`, in a transaction;
   - first check that `SELECT count(*) FROM public.consultation_requests WHERE service_id IN (…)` is 0.

## 10. Hosted authentication smoke test (needs A3; dev project + Vercel Preview)

**Vercel Preview requirements:**

| Item | Requirement |
|---|---|
| Branch | Preview of `develop` after the security PR is merged (S3 HttpOnly cookies, headers) |
| Env vars (Preview scope) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for **dev**. No service-role key. S1/S2 variables only once that branch is merged, with Turnstile test keys on Preview |
| Supabase Auth URL configuration | Site URL and redirect allow-list as agreed. Email links are built from **Site URL**, so confirmation and recovery links open the Site URL domain, not the preview, unless the Site URL is changed. Changing it is a dashboard change and needs approval |
| Email | Custom SMTP configured (hosted recovery currently fails with SMTP 550, PR #44). The built-in sender allows 2 emails per hour |
| Deployment protection | If Vercel protection is on, testers use their own Vercel access. Never share bypass tokens in documents |
| Accounts | Two **synthetic** accounts created for the test (client and admin); no personal emails. The admin role is set with trusted SQL by the dashboard owner |

**Steps** (the full list is in the W5 handoff checklist):
1. Register.
2. Log in before confirming: refused.
3. Confirm through the link.
4. Log in, then check the cookie flags: HttpOnly, Secure, SameSite=Lax, and nothing visible in `document.cookie`.
5. Load the client portal pages.
6. Client opening `/admin` is sent to `/client`; the admin is allowed. Demote, then re-promote.
7. Refresh after the JWT expires.
8. Forgot-password gives the same response for known and unknown addresses.
9. Reset the password; the other browser is signed out.
10. Log out.
11. Repeat steps 4 and 10 in Safari.
12. Function logs contain no emails, tokens or full error objects.

Record results as **hosted** evidence in SECURITY_HARDENING.md §4. Only then may S3 and S6 be described as verified on dev.

## 11. Run log template

| Field | Value |
|---|---|
| Date and time (Australia/Sydney) | |
| Operator / reviewer | |
| `develop` commit | |
| CLI version | |
| Dev project ref (first 4 characters) | |
| Gates 1–7 | pass / stop (notes) |
| Snapshot diff | identical / differences |
| Seed result (first run, second run) | |
| Smoke-test result | |
| Follow-ups | |
