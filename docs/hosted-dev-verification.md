# Future Path Studio — Hosted Development Verification

Evidence that `supabase/migrations/20261127000000_initial_schema.sql` behaves as designed on the hosted **development** project `future-path-studio-dev`. Companion to `docs/rls-policy-proposal.md`.

**Summary:** the migration was applied to `future-path-studio-dev` on 6 December 2026, and hosted read and write verification passed **96 of 96** checks (50 read, 46 write).

Only non-sensitive results are recorded here. No keys, tokens, passwords, emails, user IDs or row contents. The production project `future-path-studio` was never linked, queried or changed.

## 1. Deployment (6 December 2026)

| Step | Result |
|---|---|
| Source | `feature/w1-prokash-database` at `571fe1e` (merge of PR #30), containing correction commit `7b430eb` |
| Target check | `supabase projects list`: the project ref belongs to `future-path-studio-dev` |
| Dry run | `supabase db push --dry-run --remote=<dev ref>`: only `20261127000000_initial_schema.sql` pending |
| Apply | `supabase db push --remote=<dev ref> --yes`, exit 0 |
| History | `supabase migration list --remote=<dev ref>`: `20261127000000` in Local and Remote |
| Tool | Supabase CLI 3.5.0. In this version `db push`, `migration list` and `db query` target the **local** database unless `--remote` is given. |

## 2. Hosted structure (read-only)

Checked with `supabase db query --read-only` and `supabase/verification/privilege_snapshot.sql`.

| Check | Result |
|---|---|
| RLS enabled | all 6 tables (`profiles`, `services`, `resources`, `enquiries`, `consultation_requests`, `saved_resources`) |
| Policies | 21, names, commands, roles and expressions as in the migration |
| Triggers | 8 (6 on public tables, 2 on `auth.users`) |
| Functions | only `authenticated` may execute `is_admin()`; no other public function is executable by `anon`, `authenticated` or `service_role` |
| Table and column privileges for `anon` and `authenticated` | exactly what the migration grants |
| Comparison with a disposable local database | every section of the snapshot identical (see section 6) |

### `service_role` finding

On this project, tables created by `postgres` in `public` get these privileges by default (`pg_default_acl`):

| Role | Default privileges on a new table |
|---|---|
| `anon`, `authenticated`, `service_role` | `TRUNCATE`, `REFERENCES`, `TRIGGER`, `MAINTAIN` only |

The migration revokes everything from `anon` and `authenticated` and then grants what each needs. It grants nothing to `service_role`. So on hosted dev `service_role`:

- has **no** `SELECT`, `INSERT`, `UPDATE` or `DELETE` on any of the six tables. Requests with the secret key return `42501 permission denied`. `BYPASSRLS` does not help, because grants are checked before RLS;
- still holds `TRUNCATE`, `REFERENCES`, `TRIGGER` and `MAINTAIN` on all six tables. The Data API (PostgREST) cannot issue `TRUNCATE`, and `service_role` cannot log in directly.

**Impact today: none.** The website (including PR #21) uses only the publishable key and user sessions. Admin promotion and migrations run as `postgres` (SQL editor or CLI), not `service_role`. See `docs/rls-policy-proposal.md` section 2 for what to do if a future feature needs `service_role`.

## 3. Hosted read test: 50 of 50 passed

**Method:**
- Temporary users (two clients, one admin) were created with the Auth admin API. Their profiles came from the signup trigger, and the admin was promoted with SQL as `postgres`.
- Fixture rows were created with SQL as `postgres`.
- Every read used the **publishable key**, plus the user's own password session for signed-in actors.
- Each "hidden" check requested a row **by ID** that was known to exist, so an empty result proves RLS hid it.

| Actor | Visible | Hidden | Result |
|---|---|---|---|
| Setup | profiles created by the signup trigger with role `client` (3); admin promotion (1) | — | 4/4 |
| Anonymous | published service and resource | unpublished service and resource; a client's profile, enquiry, consultation and saved resource (`401 42501`) | 8/8 |
| Client A | published content; own profile, enquiry, consultation, saved resource | unpublished content; client B's four records; the admin's profile | 13/13 |
| Client B | the same for their own records | the same for client A's records | 13/13 |
| Admin | published and unpublished content; both clients' profiles, enquiries and consultations | both clients' saved resources (owner-only by design) | 12/12 |

## 4. Hosted write test: 46 of 46 passed

**Method:**
- Same fixtures approach as the read test, with fresh, uniquely tagged fixtures.
- Each operation under test used the publishable key and the acting user's session.
- Each case checked the HTTP response (status, error code, number of rows affected) **and** the stored result, read independently with SQL as `postgres`.
- "0 rows" responses were treated as successes only when the stored values were confirmed unchanged.

| Area | Cases | What was confirmed |
|---|---|---|
| Enquiries | 8 | **Visitor:** contact enquiry stored as `contact_page`, status `new`, no owner. Supplying `status`, `created_at` or `user_id` is refused (`42501`), and so is a visitor resource enquiry; nothing is stored in either case. **Client:** contact enquiry linked to the client. Naming another user is refused. A resource enquiry by slug is filled from the profile, replacing forged name and email. Unpublished resources give `22023`, with the same error as missing ones. |
| Consultations | 5 | Visitor and client requests stored as `pending` with the correct owner (none for visitors). Unpublished services give `22023`. Privileged fields are refused. |
| Request status | 5 | Visitor status change refused. A client's change to their own or another user's status, and to their own consultation status, affects 0 rows; stored values unchanged. A client message edit is refused. |
| Profiles | 6 | A client's name and organisation edit persisted; `role` and `email` unchanged. Role or email change refused. Blank name refused (`23514`). Editing another client affects 0 rows. The admin cannot change a client's role. |
| Saved resources | 6 | Saving a published resource works. Saving an unpublished one, saving for another user and repointing a row are refused. Removing another user's row affects 0 rows; removing one's own row deletes 1. |
| Content (non-admin) | 6 | Visitor create and delete are refused. Client create is refused; client edit, publish and delete affect 0 rows, and stored values are unchanged. |
| Admin | 10 | Enquiry status `in_progress` and consultation `confirmed` (1 row each; the other client's record unchanged). Invalid status refused (`23514`). Editing or deleting an enquiry is refused. Creating an unpublished service, editing a title, publishing a resource, and deleting a service and a resource each affect exactly 1 row; other rows unchanged. |

## 5. Cleanup and final state

**Cleanup method:**
- Every fixture ID was recorded as it was created, and a sweep by run tag caught anything a case created.
- Rows were deleted by recorded ID, in dependency order, then the users were deleted through the Auth admin API.

**Final state (read-only, after all runs):**

| Check | Result |
|---|---|
| Recorded IDs remaining in any table or `auth.users` | 0 |
| Rows carrying a run tag | 0 |
| Rows in every public table and in `auth.users` | 0 |
| Policies | 21 |
| Migration history | `20261127000000` only |
| Grants and policies | unchanged throughout |

**Note on the first fixture attempt:** it failed on the `service_role` finding above (secret-key REST access refused). Its three users were deleted and verified gone. Later runs created fixtures with SQL as `postgres` and made no grant changes.

## 6. Local verification (disposable databases)

**Setup:**
- PostgreSQL 17.12, from the `@embedded-postgres/darwin-arm64` npm package.
- Run from a temporary directory; nothing installed system-wide.
- One throwaway cluster per mode.
- **Legacy** mode = `supabase_local_shim.sql`, which recreates Supabase's older defaults.
- **Hosted** mode = the shim plus `supabase_local_shim_hosted_defaults.sql`, which recreates the defaults observed on dev.

| Run | Result |
|---|---|
| `rls_policies.test.sql`, legacy defaults | **127/127 passed** |
| `rls_policies.test.sql`, hosted defaults | **127/127 passed** |
| `rls_gap.test.sql`, legacy defaults | **90/90 passed** |
| `rls_gap.test.sql`, hosted defaults | **92/92 passed** (2 extra `service_role` checks in this mode) |
| Rollback script, re-apply, both suites (hosted defaults) | 127/127 and 92/92 passed |
| `privilege_snapshot.sql`: local (hosted defaults) vs hosted dev | all 9 sections identical |
| Negative control: extra `TRUNCATE` grant + dropped email-sync trigger | gap suite failed 5 checks, as it should |
| Negative control: dropped `profiles_protect_columns` trigger | main suite failed its 2 widened-grant checks, as it should |

`rls_gap.test.sql` covers:
- client-role privileges being identical under both defaults;
- `service_role` privileges;
- `TRUNCATE` for every client role and table;
- client B's own writes;
- registration without an email;
- email sync, including the over-254-character case;
- account deletion (profile and saved resources removed; enquiries and consultations kept, unlinked);
- constraint boundaries on every table;
- trigger protection with widened grants.

## 7. Known limitations

- **Hosted writes acted as client A only.** Client B's own writes are covered locally (`rls_gap.test.sql` section 4), not on hosted dev.
- **Some protections are local-only.** The database triggers behind the column grants (forced status, timestamps, owner) can't be reached through the API while the grants are in place. They are covered locally with deliberately widened grants.
- **Auth triggers ran only in the local shim.** Email change and account deletion were run on hosted only as fixture cleanup; their effects are verified in the local shim. A real GoTrue email-change flow on hosted dev has not been run.
- **`TRUNCATE` is checked only by privilege inspection on hosted.** No hosted `TRUNCATE` was attempted. It is executed and refused locally.
- **The website has not been exercised end to end.** Requests were made with plain HTTP calls to the Data API, not supabase-js inside the app. End-to-end checks belong with PR #21's integration.
- **Rollback has not been tried on hosted dev.** Dropping triggers on `auth.users` may need a role that owns `auth.users`.
- **The local shim imitates Supabase; it is not Supabase.** The hosted privilege snapshot matched it exactly for the six tables.
