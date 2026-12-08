# Future Path Studio — Database, RLS and Access Rules

Describes `supabase/migrations/20261127000000_initial_schema.sql` as corrected on `fix/w5-database-rls-corrections` (based on PR #17 by Prokash). Everything below matches the SQL in that file and has been checked by the automated tests in `supabase/verification/`.

**Status:**
- Tested on disposable local PostgreSQL 17.12 and 15.20 databases that imitate Supabase.
- **Applied to `future-path-studio-dev` on 6 December 2026** with `supabase db push`. Hosted verification there passed **96 of 96** read and write checks (50 read, 46 write) with temporary fixtures, plus read-only structure checks. See `docs/hosted-dev-verification.md`.
- Never apply to production without a separate decision.

## 1. Tables and relationships

```
auth.users (managed by Supabase Auth)
 ├─ 1:1  profiles.id                    ON DELETE CASCADE   (profile goes with the account)
 ├─ 1:n  enquiries.user_id              ON DELETE SET NULL  (enquiry history is kept)
 ├─ 1:n  consultation_requests.user_id  ON DELETE SET NULL  (history is kept)
 └─ 1:n  saved_resources.user_id        ON DELETE CASCADE

resources
 ├─ 1:n  enquiries.resource_id          ON DELETE SET NULL  (slug and title copies are kept)
 └─ 1:n  saved_resources.resource_id    ON DELETE CASCADE

services
 └─ 1:n  consultation_requests.service_id  ON DELETE SET NULL
```

RLS is enabled on all six tables: `profiles`, `services`, `resources`, `enquiries`, `consultation_requests` and `saved_resources`.

## 2. Roles and access

| Role | Who | How it is decided |
|---|---|---|
| Visitor | Requests with the publishable key and no session (`anon`) | — |
| Client | Any signed-in user (`authenticated`) | default for every new account |
| Admin | Signed-in user whose `profiles.role = 'admin'` | checked by `public.is_admin()` on every request; never taken from the JWT or user metadata |
| Trusted (owner) | SQL editor, `supabase db push` / `db query` (role `postgres`) | owns the tables; full access; used for migrations and for granting admin |
| `service_role` | Secret / service-role key | **not used by the website**. Has BYPASSRLS, but on current Supabase defaults the migration leaves it **no** `SELECT`, `INSERT`, `UPDATE` or `DELETE` on these tables (see "`service_role`" below) |

| Table | Visitor | Client | Admin |
|---|---|---|---|
| `profiles` | none | read own; update own `first_name`, `last_name`, `organisation` | read all; cannot change roles |
| `services` | read published | read published | read all; create, update, delete |
| `resources` | read published | read published | read all; create, update, delete |
| `enquiries` | submit contact enquiry | submit contact or resource enquiry; read own | read all; update `status` only |
| `consultation_requests` | submit (published services only) | submit; read own | read all; update `status` only |
| `saved_resources` | none | save published resources; read and remove own | none (by design) |

Nobody can delete enquiries or consultation requests through the API, and nobody can rewrite what was submitted. History is changed only by trusted SQL.

### Three layers

1. **Grants:** which tables and columns a role may touch at all.
   - Clients can insert only the columns a visitor fills in.
   - `id`, `user_id`, `status`, `created_at` and `resource_title` cannot be supplied; trying returns `42501 permission denied`.
   - Profile `id`, `email` and `role` cannot be updated.
2. **Triggers:** values a client must never choose are set by the database.
   - The owner (`user_id`), the initial status and `created_at`.
   - Identity and resource details on resource enquiries.
   - These also protect the data if a later migration widens a grant by mistake; tested.
3. **RLS policies:** which rows each user may see or change.

### Points worth knowing

- **Visitors never run `is_admin()`.** The visitor SELECT policies on `services` and `resources` are separate policies (`TO anon`) with no call to `is_admin()`, and `anon` has no EXECUTE on any public function.
- **Supabase default privileges differ between projects.** The migration must work under both behaviours, and it does (tested both ways, section 5):
  - **Older projects:** Supabase grants ALL on new tables, and EXECUTE on new functions, in `public` to `anon`, `authenticated` and `service_role`.
  - **`future-path-studio-dev` (checked 6 December 2026):** new tables created by `postgres` give `anon`, `authenticated` and `service_role` only `TRUNCATE`, `REFERENCES`, `TRIGGER` and `MAINTAIN`.
  - `REVOKE … FROM PUBLIC` does not remove grants made to named roles, so the migration revokes from `anon` and `authenticated` by name and then grants only what each needs.
  - Any future migration that adds a table or function must do the same, and must grant `service_role` explicitly if a feature needs it.
  - The comment above section 9 of the migration describes only the older behaviour. The SQL is correct for both, and the applied migration is not edited.
- **`service_role`.** On hosted dev, `service_role` holds only `TRUNCATE`, `REFERENCES`, `TRIGGER` and `MAINTAIN` on the six tables, left over from the default privileges.
  - Secret-key requests to the Data API return `42501 permission denied` (grants are checked before RLS).
  - **Nothing needs it today:**
    - the website and PR #21 use the publishable key with user sessions;
    - admin promotion uses the SQL editor;
    - Supabase Auth writes `auth.users` as `supabase_auth_admin`, and the profile triggers are SECURITY DEFINER.
  - **No follow-up migration is required.** If a server-side feature (for example a scheduled job) later needs the secret key, add a **new** migration with the narrowest grants it needs, for example `GRANT SELECT, UPDATE (status) ON public.enquiries TO service_role;`. Do not grant ALL.
  - Optional hardening, if the team wants least privilege: a new migration with `REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON <the six tables> FROM service_role;`.
- **SECURITY DEFINER functions:** only three, each with `SET search_path = ''`.
  - `is_admin()`: reports only on the caller.
  - `handle_new_auth_user()` and `handle_auth_user_email_change()`: Auth triggers.
  - The enquiry and consultation triggers are SECURITY INVOKER. They read the profile and published resources using the caller's own RLS, so they need no extra privileges.
- **Granting admin.** Only trusted SQL can grant admin, for example in the dev project's SQL editor: `update public.profiles set role = 'admin' where email = '<admin email>';` The API cannot do it: column grants and the `profiles_protect_columns` trigger both block it, even for an existing admin.

## 3. Frontend contracts and mapping decisions

The frontend was **not** changed. These are the contracts the database now supports, and what the backend wiring must send.

### Contact form (`features/enquiries`, on `develop`)

| Form field | Column | Rule (same as `features/enquiries/validation.ts`) |
|---|---|---|
| `firstName` | `first_name` | 1–100 characters after trimming |
| `lastName` | `last_name` | 1–100 |
| `email` | `email` | ≤ 254 characters, one `@`, a dot in the domain, no spaces |
| `subject` | `subject` | 1–150 |
| `message` | `message` | 1–5000 |
| `source: "contact-page"` | `source` | stored as `contact_page`, the value the client portal types (`features/client/types.ts`) already use |

When a signed-in client sends the contact form, the enquiry is linked to them (`user_id` from the session), so it appears in their portal. Visitors' enquiries have no `user_id`, and only admins can see them.

### Resource enquiry dialog (`features/resources`, on `develop`)

The dialog has no fields. It sends only the resource slug. Decisions:

| Value | How it is filled |
|---|---|
| Resource | The backend sends `resource_slug` (or `resource_id`). The database looks it up among **published** resources and stores `resource_id`, the canonical `resource_slug` and `resource_title`. Missing, unpublished and mismatched resources all give the same error. |
| Identity | Must be signed in (no email to reply to otherwise). `user_id`, `first_name`, `last_name` and `email` come from the user's profile. Anything the client sends for these is replaced. If the profile has no name, `Client` / `User` is used. |
| Subject | `Resource enquiry: <resource title>` unless one is sent |
| Message | `Sent with the "Enquire About This Resource" button. No message was added.` unless one is sent |

### Registration (PR #21)

`signUp` sends `first_name` and `last_name` in user metadata. The profile trigger:
- uses only string values;
- removes control characters, trims, and cuts names to 100 characters;
- ignores everything else, including any `role`.

Bad metadata never makes registration fail. `profiles.email` is a copy of the Auth email and follows email changes.

### Client portal (`feature/w5-utsab-client-portal`)

| Portal field | Source |
|---|---|
| `ClientEnquiry.resourceTitle` | `enquiries.resource_title`. Use this column instead of joining to `resources`: unpublished or deleted resources are hidden from clients, but the copy is kept. |
| `ClientConsultation.serviceName` | join to `services`; `null` if the service is unpublished or deleted |
| `ClientSavedResource` | join `saved_resources` to `resources`. Saved items whose resource is unpublished are hidden by RLS. |
| `ClientProfile` | own `profiles` row. `updateProfile` may change only `first_name`, `last_name` and `organisation`; send `null` rather than an empty name. |

## 4. Changes from the original PR #17 migration

Every problem below except 8 (a hardening change) was confirmed by running the test suite against the original migration: 38 of 127 checks failed.

| # | Problem | Fix |
|---|---|---|
| 1 | `anon` could execute every public function, including `is_admin()` and the trigger functions, because of Supabase default privileges (`REVOKE … FROM PUBLIC` does not remove them). | EXECUTE revoked from `PUBLIC`, `anon` and `authenticated` by name; only `authenticated` may run `is_admin()`. |
| 2 | Clients could insert any column, including `status`, `created_at`, `id` and `user_id`. Status was overwritten by a trigger, but `created_at` could be back-dated. | Column-level INSERT grants. The trigger now also forces `created_at`; it remains as a second line of defence. |
| 3 | Registration **failed** if signup metadata had a name over 100 characters (CHECK violation inside the Auth trigger). | Names are sanitised and cut to 100 characters; non-string values are ignored. |
| 4 | Registration **failed** if the email had previously belonged to another account (`profiles.email` was UNIQUE and never updated after an email change). | UNIQUE removed (Auth owns uniqueness); new trigger keeps `profiles.email` in sync with `auth.users.email`. |
| 5 | Resource enquiries could not be sent by the current dialog (it sends only the slug; the migration required `resource_id` and a message). | The database accepts a slug or id, and fills in the subject and message. |
| 6 | A resource with enquiries could not be deleted (`ON DELETE RESTRICT`), and unpublished resources hid the title from the client's history. | `ON DELETE SET NULL` plus a new `resource_title` column; slug and title copies are kept. |
| 7 | A signed-in client's contact enquiries and consultation requests were not linked to them (`user_id` was optional and client-supplied), so they never saw them. | `user_id` is always set from the session. |
| 8 | `is_admin()` and the enquiry trigger were SECURITY DEFINER where no elevated privilege was needed. | Enquiry and consultation triggers are SECURITY INVOKER; `is_admin()` stays DEFINER, as RLS on `profiles` requires. |
| 9 | Consultation requests could reference unpublished services. | Rejected unless the service is published. |
| 10 | Only column grants protected `profiles.role`. | `profiles_protect_columns` trigger also blocks client changes to `id`, `email` and `role`. |
| 11 | Blank names could be saved on profiles; enquiry and consultation emails were not checked. | Non-blank name checks; email format check matching the contact form. |
| 12 | `saved_resources.user_id` had to be sent by the client. | Defaults to `auth.uid()`; RLS still checks it. |

Kept from PR #17:
- all six tables and their columns;
- the `contact-page` → `contact_page` normalisation;
- the separate anon and authenticated SELECT policies;
- the `is_admin()` design;
- the forced initial statuses;
- the column limits;
- the indexes.

## 5. Testing the migration

### Files

| File | Purpose |
|---|---|
| `supabase/verification/supabase_local_shim.sql` | Imitates the Supabase parts the migration relies on: the roles (with `postgres` **not** a superuser), `auth.users`, `auth.uid()` and Supabase's default privileges. Only for a plain PostgreSQL server; never run it on a Supabase project. |
| `supabase/verification/rls_policies.test.sql` | 127 checks covering every rule above. Runs in one transaction and rolls back. |
| `supabase/verification/rollback_initial_schema.sql` | Dev-only rollback (see section 7) |
| `supabase/verification/supabase_local_shim_hosted_defaults.sql` | Optional overlay for the shim: reproduces the default privileges observed on `future-path-studio-dev` instead of the older Supabase defaults |
| `supabase/verification/rls_gap.test.sql` | 90 checks (92 with the hosted-defaults overlay): client B's own writes, `service_role` and `TRUNCATE` privileges, registration without email, email sync, account deletion, constraint boundaries, widened-grant protection |
| `supabase/verification/privilege_snapshot.sql` | Read-only JSON snapshot of privileges, policies and triggers; safe to run on the hosted dev project to compare it with a local database |

### How to run (plain PostgreSQL 15 or 17)

Use a throwaway cluster whose superuser is **not** called `postgres`, because the shim creates that role:

```sh
initdb -D /tmp/fps-pg -U supabase_admin --auth=trust
pg_ctl -D /tmp/fps-pg -o "-p 54329" start
createdb -h 127.0.0.1 -p 54329 -U supabase_admin fps_verify
psql -h 127.0.0.1 -p 54329 -U supabase_admin -d fps_verify -v ON_ERROR_STOP=1 -f supabase/verification/supabase_local_shim.sql
psql -h 127.0.0.1 -p 54329 -U postgres       -d fps_verify -v ON_ERROR_STOP=1 -f supabase/migrations/20261127000000_initial_schema.sql
psql -h 127.0.0.1 -p 54329 -U supabase_admin -d fps_verify -v ON_ERROR_STOP=1 -f supabase/verification/rls_policies.test.sql
```

The last command prints `PASS …` / `FAIL …` for each check and ends with `RLS tests: all 127 passed`, or with an error that gives the number of failures.

Then run `rls_gap.test.sql` the same way; it ends with `Gap tests (legacy defaults): all 90 passed`.

To test against the default privileges seen on the hosted dev project:
- use a fresh cluster (roles are cluster-wide);
- after the shim, run `supabase_local_shim_hosted_defaults.sql` as `supabase_admin`, before the migration;
- the suites then end with 127 and `Gap tests (hosted defaults): all 92 passed`.

With the Supabase CLI (needs Docker): `supabase start` applies the migration. Then run only the test file with `psql`, connected as a superuser of the local stack. This route has **not** been tried yet.

### Results (6 December 2026)

PostgreSQL binaries from the `@embedded-postgres/darwin-arm64` npm package, in a temporary directory; nothing was installed system-wide.

| Run | Result |
|---|---|
| Corrected migration on PostgreSQL 17.12, applied as non-superuser `postgres` | applies cleanly; **127/127 passed** |
| Corrected migration on PostgreSQL 15.20 | applies cleanly; **127/127 passed** |
| Original PR #17 migration (`67a64bc`), same suite | applies cleanly; 89 passed, **38 failed** (the problems in section 4) |
| Mutation check: 24 deliberate regressions, one at a time | 22 caught. The 2 that pass are equivalent: the removed `is_published` condition is already enforced by the caller's RLS inside the lookup. |
| Rollback script, then re-apply, then suite | rollback removes all tables, functions and Auth triggers and keeps Auth users; re-apply and 127/127 pass |
| Applying the migration a second time without rollback | fails: `must be owner of relation users` (`DROP TRIGGER … ON auth.users`). This is the same in the original. Supabase applies each migration once, so this matters only for manual re-runs. |

What the 127 checks cover:
- **Structure:** RLS on all six tables; every SECURITY DEFINER function pins `search_path`; no function executable by `anon`, and only `is_admin()` by `authenticated`; no anon policy calls `is_admin()`; exact table and column privileges.
- **Registration:** a client profile is created; role metadata is ignored; oversized and non-string names are handled; missing metadata is handled; email changes are followed; a released email can be reused; duplicate SSO-style emails work.
- **Visitors:**
  - only published services and resources are visible;
  - every private table and `auth.users` is refused;
  - contact enquiries work and are normalised;
  - status, `created_at` and `user_id` cannot be set;
  - resource enquiries are refused;
  - consultations work for published services only;
  - no writes to content.
- **Clients:**
  - only their own profile is visible;
  - no self-promotion and no email or id change;
  - names and organisation are editable;
  - blank names are rejected;
  - enquiries and consultations are linked to them and cannot be attributed to someone else;
  - resource enquiries work exactly as the current dialog sends them, and identity is replaced;
  - unpublished and missing resources give the same error;
  - saved resources are restricted to their own, published ones;
  - no status changes, no content writes, no TRUNCATE;
  - client B sees nothing of client A's.
- **Admins:**
  - see everything except saved resources;
  - manage content and update statuses;
  - invalid status values are rejected;
  - cannot edit submissions, grant admin or delete history.
- **Deletion:** resources and services can be deleted and history is kept; deleting an Auth user keeps their enquiries, unlinked.
- **Constraints:** email format, every length limit (and the maximum lengths accepted), blank names, unknown source, contact enquiries carrying a resource, phone length.
- **Second line of defence:** with grants deliberately widened, the triggers still force safe values and still block role and email changes.

Additional local results (6 December 2026, PostgreSQL 17.12, one disposable cluster per mode):

| Run | Result |
|---|---|
| `rls_policies.test.sql`, older defaults / hosted-dev defaults | 127/127 and 127/127 passed |
| `rls_gap.test.sql`, older defaults / hosted-dev defaults | 90/90 and 92/92 passed |
| Rollback, re-apply, both suites (hosted-dev defaults) | 127/127 and 92/92 passed |
| `privilege_snapshot.sql`, local (hosted-dev defaults) vs hosted dev | identical |
| Negative controls (extra `TRUNCATE` grant, dropped email-sync trigger, dropped `profiles_protect_columns`) | detected by the suites |

### Verified on the hosted dev project

See `docs/hosted-dev-verification.md`.
- GoTrue creating users (signup trigger profiles), PostgREST reads and writes with the publishable key and real sessions: 50/50 read and 46/46 write checks (96/96 in total).
- The hosted default privileges; and that PostgREST inserts sending only the submitted columns work with the column-level grants.

### Not verified yet

- The website itself calling Supabase through supabase-js (belongs with PR #21's integration).
- A real email change through GoTrue on hosted dev (the trigger is verified locally).
- Whether the hosted `postgres` role can drop triggers on `auth.users` (affects rollback only).

## 6. Deploying to the development project

Done for `future-path-studio-dev` on 6 December 2026, before PR approval, with explicit approval for hosted testing, so that the PR could be tested on the real stack. Steps 1–4 and the access checks in step 7 were carried out (`docs/hosted-dev-verification.md`); steps 5 and 6 (real admin account, seed content) are still to do. Steps, for reference and for any reset of the dev project:

1. Confirm the target project ref is the dev project (Dashboard → Project Settings), not production.
2. Back up anything in the dev database you want to keep. The migration assumes the six tables do not exist yet. `CREATE TABLE IF NOT EXISTS` would silently keep an older table definition.
3. Apply the migration, either:
   - `supabase link --project-ref <dev ref>` then `supabase db push`, which records it as applied; or
   - paste the file into the dev SQL editor, which does not record it in the migration history.
4. Check RLS and policies with the two queries at the end of the migration file.
5. Grant admin to the test admin account with trusted SQL (section 2).
6. Add `services` and `resources` rows. The resource slugs must match `features/resources/resources.ts`, or resource enquiries will be rejected.
7. Run the manual checks, through the website where possible:
   - register (a profile is created with role `client`);
   - send a contact enquiry as a visitor and as a client;
   - client A and client B cannot see each other's data;
   - a client cannot promote themselves;
   - the admin sees everything.

## 7. Rollback

- **Development:** run `supabase/verification/rollback_initial_schema.sql`. It deletes all six tables and their data, the functions and the two `auth.users` triggers; Auth users are kept.
  - Dropping the triggers needs the owner of `auth.users`. If the SQL editor reports `must be owner of relation users`, drop the triggers from a role that has that privilege, or reset the dev database (`supabase db reset --linked`, dev only; this erases all dev data).
  - Remove the migration's row from the migration history if it was applied with `db push`.
- **Production:** not applicable yet. Once real data exists, never roll back by dropping tables. Write a forward migration instead.

## 8. Backend integration still required

None of this is in this branch; the frontend is unchanged.

1. **Contact form** (`features/enquiries/store.ts`):
   - implement `EnquiryStore` with the cookie-session Supabase client from PR #21;
   - insert `{ source: 'contact-page', first_name, last_name, email, subject, message }`;
   - do **not** call `.select()` after the insert: visitors have no SELECT, so asking for the row back fails;
   - log only the error code, not the error object, which includes the submitted values.
2. **Resource enquiry** (`features/resources/requestResourceEnquiry.ts`):
   - insert `{ source: 'resource', resource_slug }` with the cookie-session client;
   - **visitors are refused.** Today the dialog is shown to everyone, so a "sign in to enquire" state is needed. This is a UI and Figma decision, not taken here;
   - error `22023` means the resource is not available.
3. **Admin role** (PR #21, `features/auth/roles.ts`): `resolveRole()` can read `profiles.role` for the current user through the session client; RLS returns only their own row. This unblocks the admin guard once both PRs are merged.
4. **Client portal** (Utsab, W5): queries and mapping as in section 3.
5. **Seed content:** `services` and `resources` rows matching the slugs used by the site. Not included here; the content source of truth needs a team decision.

## 9. Remaining risks

- **Real stack untested:** not yet run on Supabase itself (section 5). Repeat the checks on the dev project before relying on them.
- **Spam:** visitors can insert enquiries and consultation requests. There is no rate limit or CAPTCHA at the database level; add them in the Server Actions (PR #21 items S1 and S2).
- **Error details:** constraint errors include a `Failing row contains …` detail with the submitted values. These are only the caller's own data, but the backend should not show or log raw errors.
- **Admin trust:** admins can read every profile, including email addresses, and delete content. Grant the role sparingly.
- **Future migrations:**
  - Depending on the project's defaults, new tables and functions in `public` are either fully exposed to `anon` and `authenticated` (older defaults) or carry `TRUNCATE`, `REFERENCES`, `TRIGGER` and `MAINTAIN` for them (current dev defaults), until revoked.
  - `service_role` gets no data access unless granted explicitly.
  - Revoke and grant explicitly in every migration, and re-run `privilege_snapshot.sql` after applying it.
- **Smaller gaps:**
  - `preferred_date` may be in the past;
  - consultation history does not keep a copy of the service name;
  - the email check is deliberately simple.

## 10. Environments

- **Development:** `future-path-studio-dev`, the only permitted target for this migration and its manual checks.
- **Production:** `future-path-studio`. Do not run this migration or any test SQL against it.
- Never commit `.env` files, service-role keys or database passwords.
