# Hosted development database: migration, seed and smoke-test runbook

**Status: PREPARED, NOT EXECUTED.**
- Nothing in this runbook has been run against any hosted project.
- **Target: the development project only (`future-path-studio-dev`). Production is out of scope.** Production needs its own written approval and its own run of this runbook.

Prepared 29 December 2026 by Binaya. Revised 31 December 2026: backup (§2), recovery (§8) and CLI commands.

**CLI commands** were checked against the built-in help of Supabase CLI 3.5.0. `--linked` is deprecated and is removed in v4, so every command names its target with `--remote=<dev-ref>`. Without `--remote`, these commands use the **local** database.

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
4. Do not link the checkout. Pass `--remote=<dev-ref>` to every command, so that the target is always visible.
5. Then **confirm** the target:
   - run `supabase db query --read-only --remote=<dev-ref> "SELECT current_database()"`. It prints `Target: project …`, with the project ref and, when the CLI knows it, the name;
   - in the dashboard, Project Settings → General, the name and ref are the dev project's.

   **Gate 1:** both show the dev project. If either shows another project, stop. The CLI adds "· production" to every project that is not a Supabase preview branch; that label does not mean the production project.
6. Never put the database password or keys on the command line where shell history keeps them. Use the CLI prompt or an environment variable set for the session only.

## 2. Backup and recovery point (before any change)

1. **Plan check.** Run `supabase backups list --remote=<dev-ref>`, and record the backups listed and whether point-in-time recovery (PITR) is on. If the list is empty and PITR is off, the dump below is the **only** recovery point.
2. **Always take a logical dump** with `pg_dump` 17 or newer (the server is PostgreSQL 17). `supabase db dump --remote=<dev-ref> --schema public,supabase_migrations` is an alternative only where Docker or Podman is installed; it dumps the schema and, with `--data-only`, the data separately.
   - **Purpose:** an application-data recovery point for this migration. It is **not** a complete Supabase disaster-recovery backup, and it cannot rebuild the project.
   - **Scope:** the schemas `public` (tables, rows, policies, privileges, functions) and `supabase_migrations` (migration history):
     - `pg_dump -h <db-host> -U postgres -d postgres -W -Fc -n public -n supabase_migrations -f app.dump`
   - **Never export** `auth.users`, `auth.identities` or any other Auth table. The archive must contain no password hashes, identity-provider credentials, sessions, tokens, Vault secrets or API keys. Also not included: Storage, extensions, cluster roles and dashboard settings.
   - **Evidence:** record row counts, checksums, policies, privileges, functions and triggers (including the two application triggers on `auth.users`, which this archive does not contain) with read-only queries before and after the dump. Both must match.
   - **Connection:** `PGSSLMODE=verify-full`, with the CA certificate from the dashboard's database settings in `PGSSLROOTCERT`. `-W` asks for the password. Never put it in the command, a file or an environment variable.
   - **Storage:** write straight into AES-256 encrypted, access-restricted storage outside the repository, never to an unencrypted disk location. `profiles` and `enquiries` contain names, email addresses and messages. Never commit or upload the archive.
3. **Gate 2:** the archive exists, its table list and checksum are recorded, the plan's backup status is recorded, and an **isolated restore test** has passed:
   - a disposable local PostgreSQL 17 inside the encrypted storage, with no TCP port and with network access blocked, so that restored data cannot trigger emails or requests;
   - synthetic `auth.users` rows with only the user IDs that the application tables refer to;
   - the same schema, policies, privileges, functions, row counts and checksums as hosted dev;
   - this migration, applied to the restored copy, reports six "already matches" and changes nothing else.

   Never test a restore on a hosted project.

## 3. Read-only schema preflight

Run each query with `supabase db query --read-only --remote=<dev-ref> "<SQL>"`, or in the SQL editor with a read-only role. Expected results come from DATA_CONTRACT.md §3, verified locally on 28 December 2026.

| # | Check | Command / SQL | Expected |
|---|---|---|---|
| P1 | Privilege snapshot | `supabase db query --read-only --remote=<dev-ref> -f supabase/verification/privilege_snapshot.sql > before.json` | Saved. Compare it with §3 of the contract |
| P2 | Resource columns present (PR #34's manual change) | `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema='public' AND table_name='resources' AND column_name IN ('meta','featured','sections','preview_slot') ORDER BY 1` | 4 rows, types and defaults as in the migration's spec table |
| P3 | Indexes | `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='resources'` | Includes `resources_one_featured_idx` and `resources_published_created_at_idx` with the expected definitions, or they are absent (the migration then creates them) |
| P4 | Featured count | `SELECT count(*) FROM public.resources WHERE featured` | 0 or 1 |
| P5 | Row counts and checksum | `SELECT (SELECT count(*) FROM public.services) s, (SELECT count(*) FROM public.resources) r, (SELECT count(*) FROM public.profiles) p, (SELECT count(*) FROM public.enquiries) e, (SELECT count(*) FROM public.consultation_requests) c, (SELECT count(*) FROM public.saved_resources) sr` and `SELECT md5(string_agg(row_to_json(x)::text, ',' ORDER BY id)) FROM public.resources x` | Recorded (PR #44 reported 0 published services and 7 resources) |
| P6 | Exposed API schemas | Dashboard → Settings → API → Exposed schemas | `public` (and `graphql_public`) only. Needed later by the submission gate |
| P7 | Extensions | `SELECT extname, extnamespace::regnamespace FROM pg_extension WHERE extname='pgcrypto'` | `pgcrypto`, `extensions`. Needed later by the submission gate; not by this migration |

**Gate 3:** P2–P4 match one of the two states the migration handles ("already matches" or "missing, will be added"). If a column exists with a different type or default, the migration aborts by design. Stop and report.

## 4. Migration history comparison

1. Run `supabase db query --read-only --remote=<dev-ref> "SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version"` and compare it with the files in `supabase/migrations/`.
2. **Expected:**
   - `20261127000000` is applied on both local and remote;
   - `20261221000000` is local only;
   - there are no remote-only migrations.
3. **Gate 4:** if the remote has a migration the repository does not, or `20261127000000` is missing remotely, stop. Someone changed dev outside the repository, or the checkout is out of date, and that must be resolved first. The CLI may suggest `supabase migration repair`, `supabase db pull` or `--include-all`. Do not run any of them (see §8).

## 5. Dry run

1. Run `supabase db push --remote=<dev-ref> --skip-vault --dry-run`.
   - This applies nothing, but `db push` and `migration list` may create or renew the CLI's temporary login role on the project. A1 must cover that.
2. **Gate 5:** the plan lists exactly one migration, `20261221000000_reconcile_resource_content_fields.sql`, and nothing else (no seed, no other file).

## 6. Apply (needs A1)

1. Run `supabase db push --remote=<dev-ref> --skip-vault`. Read the target and the file name before confirming.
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
3. Repeat the §4 history query. `20261221000000` is now listed after `20261127000000`.
4. **Anonymous REST reads,** read-only, with the dev publishable key from the dashboard (do not paste it into logs):
   - `GET /rest/v1/resources?select=slug&is_published=eq.true` returns 200 with the published slugs;
   - `GET /rest/v1/enquiries?select=id` returns 401 or 403;
   - `GET /rest/v1/profiles?select=id` returns 401 or 403, or an empty list.
5. **Gate 7:** all as expected. Record the results, with no keys, ids or emails, in DATA_CONTRACT.md §3 under "hosted dev".

**Write tests on hosted dev** (direct REST insert attempts and similar) are **not** part of this runbook. They need explicit approval, and the submission gate work covers them later.

## 8. Rollback and recovery

**Principle: preserve existing data.** On hosted dev the four columns (`meta`, `featured`, `sections`, `preview_slot`) and the two indexes existed **before** this migration, and the columns hold live catalogue content. The migration is expected to add only its own row to the migration history. There is therefore nothing to undo in the schema.

**Never, as a rollback:**
- drop any of the four columns: that would delete catalogue content;
- drop `resources_one_featured_idx` or `resources_published_created_at_idx`: they were there before;
- run `supabase migration repair`, edit the history table, or run `supabase/verification/rollback_initial_schema.sql`.

### 8.1 During the migration: transaction rollback (automatic)

The migration runs in one transaction. If any check fails, it raises an exception, PostgreSQL undoes everything, and the CLI records no history row. No recovery step is needed.

1. Record the message and stop.
2. Confirm that nothing changed: repeat P1, P5 and the §4 history query, and compare them with the results from before.
3. Investigate on a local restore of the §2 archive. Do not retry until the cause is understood and the approver agrees.

If the connection is lost and the outcome is unknown, use step 2 to find out. The CLI writes the history row separately, so the migration can have committed without being recorded. Running it again is then safe by design (every object "already matches"), but only after step 2 and with the approver's agreement.

### 8.2 After the migration: recovery (manual, separately approved)

Once the migration has committed, it cannot be rolled back. Any later change is a **new** operation with its own review and written approval.

| Situation | Action |
|---|---|
| The snapshot, row counts or checksum differ from before | Stop all further steps, change nothing and inform the approver. First check whether someone edited the catalogue in the meantime: that is a normal edit and must be kept. Otherwise compare hosted dev with a local restore of the §2 archive to find the exact difference |
| A schema, policy or privilege correction is needed | Write a **new forward migration** for that one difference. Test it on a local restore, have it reviewed separately (Regan), then apply it with its own approval. It must not remove existing columns, indexes or rows |
| The migration reports "Added column" or "Created index" on hosted dev | Unexpected: P2 and P3 showed that they exist. Stop and inform the approver. Do not drop anything |
| Rows are damaged (not expected: the migration updates no row) | Work out the affected rows from a **local** restore of the §2 archive. Correct only those rows with a reviewed statement, keeping any newer edits. Never restore the archive over the hosted database |
| Migration history does not match the repository | Stop. First find out why, by comparing the §4 history query with the repository. `supabase migration repair` changes only the history table, not the schema, so it can hide a real difference. It is never run automatically or because the CLI suggests it, only as a separately approved step with Regan's review and the history recorded before and after |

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
