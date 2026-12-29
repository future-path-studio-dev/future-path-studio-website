# Data contract (W5-B2) — DRAFT FOR REVIEW

**Status:** DRAFT FOR REVIEW. Branch `feature/w5-binaya-data-contract` (from `origin/develop` `9d484c3`; `develop` `c93a6de` merged in on 28 December 2026 without conflicts). It adds the resource reconciliation migration, its verification suite and a candidate development seed, all verified on disposable local databases only. **No migration or seed has been run on any hosted database**, and no catalogue application code is implemented yet.
**Owner:** Binaya. **Reviewer:** Regan.
**Sources:** `supabase/migrations/20261127000000_initial_schema.sql` (cited as `M:<line>`), the read-only hosted-dev audit of 21 December 2026, the client plan *6-Week Website Development and Individual Task Allocation Plan* (cited as "client plan"), and the original requirements `week-5.docx` (user stories, acceptance criteria and Prokash's functional requirements; cited as "US<n>").

Conventions: **MUST** is part of the contract; *Decision* marks something not yet approved.

---

## 1. Principles

1. **The database enforces; the app validates.** Grants, triggers and RLS (M:477–692) are the security boundary. App validation gives friendly errors only and must never be the only check.
2. **Clients send the minimum.** Owner, status, timestamps, resource titles and identity on resource enquiries are derived by the database (M:294–452) and are never sent.
3. **Slugs in, UUIDs inside.** The browser only ever sends slugs. The server resolves a slug to a UUID among **published** rows.
4. **Public reads never use a session.** Public catalogue queries use the cookie-less client and filter `is_published = true` explicitly, so an administrator browsing the public site never sees unpublished rows.
5. **Honest states.** Every read returns one of: `ok` (possibly empty), `not_found`, or `unavailable`. Empty is never reported as a failure, and a failure is never shown as empty or replaced by static or fictional records.
6. **Errors are logged as a code only.** No messages, tokens, emails or row contents (same rule as S5, `features/auth/roles.ts`).

## 2. Schema and enums

### 2.1 Tables (as applied; see M:36–135)

| Table | Columns (✱ required) | Notes |
|---|---|---|
| `profiles` | `id`✱ uuid PK→auth.users (cascade); `first_name`, `last_name` (1–100 when set); `email` (copy, ≤254); `organisation` (≤200); `role`✱ default `client`; `created_at`✱, `updated_at`✱ | Created by trigger on sign-up (M:214–252) |
| `services` | `id`✱ uuid; `title`✱ 1–150; `slug`✱ unique 1–160; `description`; `category` (≤100); `is_published`✱ default false; `created_at`✱ | No `updated_at`, no ordering column |
| `resources` | `id`✱; `title`✱ 1–200; `slug`✱ unique 1–200; `description`; `category`✱ 1–100; `resource_type` (≤100); `is_published`✱ default false; `created_at`✱; **`meta` text; `featured`✱ boolean default false; `sections` jsonb; `preview_slot`✱ boolean default false** | Bold columns: hosted dev only until the [reconciliation migration](#3-database-reconciliation-migration) |
| `enquiries` | `id`✱; `user_id` (db-derived); `resource_id`, `resource_slug`, `resource_title`; `source`✱; `first_name`✱, `last_name`✱ 1–100; `email`✱ ≤254 + pattern; `subject`✱ 1–150; `message`✱ 1–5000; `status`✱; `created_at`✱ | Cross-check: source ↔ resource fields (M:103–107) |
| `consultation_requests` | `id`✱; `user_id` (db-derived); `service_id` → services (set null); `first_name`✱, `last_name`✱; `email`✱; `phone` ≤40; `preferred_date` date; `message` ≤5000; `status`✱; `created_at`✱ | Trigger rejects unpublished services (M:397) |
| `saved_resources` | `id`✱; `user_id`✱ default `auth.uid()`; `resource_id`✱; `created_at`✱; unique (`user_id`, `resource_id`) | Insert only for published resources (M:676–687) |

### 2.2 Enums (closed sets; the database CHECK constraints are authoritative)

```ts
export const ROLES = ["client", "admin"] as const;                                   // M:48
export const ENQUIRY_SOURCES = ["contact_page", "resource"] as const;                 // M:84 (submission channel)
export const ENQUIRY_STATUSES = ["new", "in_progress", "resolved"] as const;          // M:98
export const CONSULTATION_STATUSES = ["pending", "confirmed", "completed", "cancelled"] as const; // M:124
// Catalogue publication is the boolean is_published. "Archived" is NOT a status.
```

`enquiries.source` is the **submission channel** (which form was used). It is not the **acquisition source** (how the visitor found the business). Acquisition source is an original requirement (US17 – Record Enquiry Source) whose fields and options still need client approval (*Decision D12*); no column is added for it by this contract, and `source` must never be reused for it.

**Display labels (UI mapping, not stored values).** The client plan lists status chips "New, In Progress, Responded, Closed, Completed, Not Started". These do not map one-to-one to the approved database values. Proposed labels: `new`→"New", `in_progress`→"In Progress", `resolved`→"Resolved"; `pending`→"Pending", `confirmed`→"Confirmed", `completed`→"Completed", `cancelled`→"Cancelled". US15 (Update Enquiry Status) names the enquiry statuses **New, Contacted, Closed**. The approved database values stay `new`, `in_progress`, `resolved`; whether the admin labels read "Contacted" for `in_progress` and "Closed" for `resolved` is *Decision D7*. No database status is added or renamed.

## 3. Database reconciliation migration

**Problem (verified 21 Dec 2026, read-only):** hosted dev has `resources.meta`, `featured`, `sections`, `preview_slot` and the indexes `resources_one_featured_idx`, `resources_published_created_at_idx`, but its migration history contains only `20261127000000`. The objects match PR #34's `20261211000000_add_resource_content_fields.sql` exactly.

**File:** `supabase/migrations/20261221000000_reconcile_resource_content_fields.sql`. It does not touch `20261127000000_initial_schema.sql`, and uses the same `BEGIN … COMMIT` and `$$` conventions as that migration, which the Supabase CLI has already applied to hosted dev.

All checks run before anything changes, and run again afterwards. Any failure raises an exception, and the whole migration rolls back.

| Check | Rule |
|---|---|
| Columns | `meta text NULL`, `featured boolean NOT NULL DEFAULT false`, `sections jsonb NULL`, `preview_slot boolean NOT NULL DEFAULT false`. A missing column is added. An existing one must match type, nullability and default exactly, and must be an ordinary column (not generated, not identity) |
| Indexes | Exact `pg_get_indexdef` text, including uniqueness, sort order and predicate, and the table it belongs to. It must also be operational: `indisvalid`, `indisready` and `indislive` all true. A missing index is created. The name being used by another object or table is rejected |
| Featured state | At most one featured resource. A featured resource that is **unpublished is accepted and left unchanged**: RLS and the published-only public queries keep it hidden (§5.3). "Featured must be published" is the optional rule in *Decision D4*, not part of reconciliation |
| RLS | Enabled on `public.resources` |
| Policies | Exactly the five existing policies, each with the exact permissive flag, roles, command and USING/WITH CHECK expressions |
| Table privileges | anon exactly `SELECT`; authenticated exactly `DELETE, INSERT, SELECT, UPDATE` (no `TRUNCATE`, `REFERENCES`, `TRIGGER`, `MAINTAIN`) |
| Column privileges | None on any `resources` column |
| Triggers | None on `resources` |

It changes no data and adds no GRANT, COMMENT or other object. On hosted dev it is expected to be a no-op apart from the migration-history row. Locally, a hosted-like database was verified identical before and after, and its privilege snapshot equals the hosted dev snapshot in all nine sections.

**Exposure review.** `resources` has table-level grants only, and table-level grants cover new columns automatically. So:

- visitors and clients can read `meta`, `featured`, `sections` and `preview_slot` on **published** rows only (RLS M:589–595). This is intended public content, none of it personal or secret.
- only admins can write them (RLS M:597–611).
- no new privilege is needed, and none is added.

**Optional shape checks (*Decision D4*, not in this migration):** `CHECK (sections IS NULL OR jsonb_typeof(sections) = 'array')` and `CHECK (NOT featured OR is_published)`.

**PR #34 interaction:** PR #34's two migration files must be removed from that PR before it merges. Otherwise their timestamp (`20261211…`) sorts before this migration, and their seed would overwrite and republish data (see §12).

### 3.1 Local verification (21 December 2026)

**Summary:**

| Measure | Result |
|---|---|
| Harness checks | **91/91 passed**: 70 against plain PostgreSQL (§3.1, §12) and 21 through the Supabase CLI (§3.2) |
| SQL assertions | **802 passed across 11 suite runs**. The reconcile suite (34) ran 6 times, the RLS suite (127) 4 times and the gap suite (90) once |
| Incompatible schemas | **36/36 rejected**, each with a specific message and no partial change |
| Supabase CLI runner | **21/21** (local database URL only) |
| Seed | **10/10** |
| Data preservation | Every resource and service row (ids, values, `created_at`) identical before and after the migration on hosted-like databases. An unpublished featured row is left unchanged |
| Privilege preservation | `privilege_snapshot.sql` identical before and after (fresh and hosted-like); the hosted-like result equals the read-only hosted dev snapshot in 9/9 sections; no GRANT or REVOKE in the migration |
| Not tested | The hosted connection path (`supabase db push` against the dev project). See the limitations in §3.2 |

A harness check is one PASS/FAIL outcome. It can be a migration run, a snapshot comparison, a seed result, or one whole test-suite run. The SQL assertion counts are the checks inside those suite runs: 8 runs within the 70 plain-PostgreSQL checks (607 assertions), and 3 within the 21 CLI checks (195 assertions).

Environment:
- PostgreSQL 17.12 (the same version as hosted dev), from the `@embedded-postgres/darwin-arm64` package in a temporary directory.
- One fresh cluster per scenario.
- Listens on a private Unix socket only, with no TCP port, so it cannot be reached by or confused with any hosted database.
- Prepared with `supabase_local_shim.sql` (+ `supabase_local_shim_hosted_defaults.sql`).
- Migrations applied as the non-superuser `postgres` role, like `supabase db push`.

| Scenario | Result |
|---|---|
| A. Fresh database: initial schema, then reconciliation | Applies; 4 columns added, 2 indexes created; `reconcile_resources.test.sql` 34/34; `rls_policies.test.sql` 127/127; a second run is a verified no-op |
| A2. Fresh, legacy Supabase defaults | Applies; `rls_gap.test.sql` 90/90; `rls_policies.test.sql` 127/127 |
| B. Hosted-like (PR #34's SQL applied by hand) with 7 synthetic resources and 3 services | All 6 objects verified as matching, nothing created; schema, privileges, policies and every row (ids, values, timestamps) unchanged; 34/34 |
| B2. Hosted-like, empty catalogue | 127/127 and 34/34 |
| B3. Hosted-like with an **unpublished featured** resource | Accepted, twice; the row is unchanged; anon and signed-in non-admin featured, published-featured and by-slug queries return 0 rows for it; 34/34 |
| C. 36 incompatible databases | All rejected with a specific message, with no partial change (schema, index state, privilege and data snapshots identical before and after) |
| E. Privilege snapshot (`privilege_snapshot.sql`) | Identical before and after, fresh and hosted-like; the hosted-like result equals the read-only hosted dev snapshot in 9/9 sections |
| F. **Supabase CLI 3.5.0** `supabase db push` / `migration list` against a disposable database (§3.2) | 21/21 |

The 36 rejected cases were:
- **Columns:** wrong types (`varchar`, `json`, `text`), nullable `featured`, wrong defaults, NOT NULL `sections`; a generated `featured` whose type, NOT NULL and expression are otherwise identical; a generated `sections`; a generated `preview_slot`; an identity `meta`.
- **Indexes:** non-unique featured index, missing predicate, ascending sort, wrong predicate, name used on another table, name used by a table, a conflicting index while the columns were still missing.
- **Index state:** a featured index left INVALID by a real failed `CREATE UNIQUE INDEX CONCURRENTLY`, with identical definition text. Also `indisvalid`, `indisready` and `indislive` each set false; these three are simulated by a catalogue update, because PostgreSQL produces such states only transiently during concurrent builds and drops.
- **Featured state:** two featured rows.
- **Privileges:** column privileges on a new and on an original column, extra `INSERT` for anon, extra `TRUNCATE` for authenticated.
- **Security:** RLS disabled; a visitor policy widened; an admin policy weakened; a policy's roles changed; an extra policy; a dropped policy; a policy made restrictive; a trigger added.

Identity columns can only be integer types, so an identity `featured`, `sections` or `preview_slot` is impossible. PostgreSQL 17 has stored generated columns only (virtual ones arrive in 18); the check reads `attgenerated` and covers both.

`reconcile_resources.test.sql` (34 assertions) checks behaviour, not only definitions, using synthetic `example.com` accounts:
- the columns are ordinary, with exact definitions; the indexes have exact definitions and are valid, ready and live.
- anon reads the new columns of published rows only, and can't insert, update, delete or run `is_admin()`.
- a client reads published rows only, and its updates and deletes change nothing.
- `is_admin()` is false for a client and true for an admin.
- an admin reads unpublished rows, edits `meta`, `sections` and `preview_slot`, moves `featured` in one statement, and inserts and deletes.
- a second featured row is rejected by the index.
- after the admin unpublishes the featured resource, it stays featured for the admin, but anon and client featured and by-slug queries return nothing.

### 3.1.1 How to repeat the tests (Regan)

**Requirements and safety rules:**
- PostgreSQL 17 client and server binaries: `initdb`, `pg_ctl`, `psql`. Use Homebrew `postgresql@17`, or the `@embedded-postgres/<platform>` npm package unpacked in a temporary folder, as in `docs/rls-policy-proposal.md`.
- Use a throwaway data directory and socket folder. **Never point these commands at a Supabase project:** the test files create auth users and change grants.
- All rows are synthetic, with `example.com` addresses.

**1. Start a throwaway cluster.** The superuser must not be `postgres`, because the shim creates `postgres` as a non-superuser, as on Supabase.

```sh
export PGTEST=$(mktemp -d); mkdir "$PGTEST/sock"
initdb -D "$PGTEST/data" -U supabase_admin --auth=trust -E UTF8 --no-locale
pg_ctl -D "$PGTEST/data" -l "$PGTEST/log" -o "-c listen_addresses='' -k $PGTEST/sock -p 55433" -w start
q() { psql -h "$PGTEST/sock" -p 55433 -v ON_ERROR_STOP=1 -U "$@"; }   # q <role> -d <db> -f <file>
```

**2. Fresh install (scenario A).**

```sh
q supabase_admin -d postgres -c "CREATE DATABASE fa"
q supabase_admin -d fa -f supabase/verification/supabase_local_shim.sql
q supabase_admin -d fa -f supabase/verification/supabase_local_shim_hosted_defaults.sql
q postgres       -d fa -f supabase/migrations/20261127000000_initial_schema.sql
q postgres       -d fa -f supabase/migrations/20261221000000_reconcile_resource_content_fields.sql   # NOTICE: 4 "Added column", 2 "Created index"
q supabase_admin -d fa -f supabase/verification/reconcile_resources.test.sql                         # "Reconciliation tests: all 34 passed"
q supabase_admin -d fa -f supabase/verification/rls_policies.test.sql                                # "RLS tests: all 127 passed"
q postgres       -d fa -f supabase/verification/featured_update_order.test.sql                        # four "PASS" notices (temporary table only)
q postgres       -d fa -f supabase/migrations/20261221000000_reconcile_resource_content_fields.sql   # second run: 6 "already matches"
```

For `rls_gap.test.sql` (90), skip `supabase_local_shim_hosted_defaults.sql` and use a new database.

**3. Hosted-like upgrade (scenarios B, B3).** Make another database the same way, but stop after the initial schema. Then reproduce the manual hosted change, which is PR #34's `20261211000000_add_resource_content_fields.sql`, run as `postgres`:

```sql
ALTER TABLE public.resources
ADD COLUMN IF NOT EXISTS meta TEXT,
ADD COLUMN IF NOT EXISTS featured BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS sections JSONB,
ADD COLUMN IF NOT EXISTS preview_slot BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS resources_published_created_at_idx ON public.resources (created_at DESC) WHERE is_published = TRUE;
CREATE UNIQUE INDEX IF NOT EXISTS resources_one_featured_idx ON public.resources (featured) WHERE featured = TRUE;
```

Then:
1. Insert a few synthetic resources, including one with `featured = true, is_published = false`.
2. Save the output of `supabase/verification/privilege_snapshot.sql`, and of `SELECT md5(string_agg(row_to_json(r)::text, ',' ORDER BY id)) FROM public.resources r`.
3. Run the migration. Expect 6 "already matches" notices.
4. Run both again; the output must be identical.
5. As `SET ROLE anon` and `SET ROLE authenticated`, `SELECT count(*) FROM public.resources WHERE featured` must return 0.

**4. Rejection (scenario C).** On a hosted-like database, break one thing, run the migration, and compare the step 3 snapshots: the run must fail and the snapshots must be identical. Examples, each in a new database:
- `GRANT INSERT ON public.resources TO anon` → *"anon has table privileges INSERT,SELECT"*.
- `ALTER POLICY resources_read_public_published ON public.resources USING (true)` → *"Policy … has a changed definition"*.
- Two `featured = true` rows → *"2 resources are featured"*. Drop the unique index first.
- A generated column, made on a database without the hosted change: `ALTER TABLE public.resources ADD COLUMN featured BOOLEAN GENERATED ALWAYS AS (false) STORED NOT NULL` → *"generated or identity column"*.
- A real invalid index:
  1. Create the columns and the published index.
  2. Insert two featured rows as `supabase_admin`.
  3. Run `CREATE UNIQUE INDEX CONCURRENTLY resources_one_featured_idx ON public.resources (featured) WHERE featured = TRUE`. It fails and leaves an invalid index.
  4. Unfeature one row.
  5. Run the migration → *"is not operational"*.

**5. Seed (§12).** On a database from step 2, run `supabase/seed/catalogue.dev.sql` as `postgres` (expect "6 inserted" and "7 inserted"). Then:
1. Run it again: 0 inserted, and the step 3 snapshots are unchanged.
2. Edit or unpublish a seeded row, then run it again: the row is unchanged, and a "differs from the candidate seed in: …" notice is printed.
3. On a new database, insert another featured resource first, then run the seed: it fails with *"Featured conflict"*, and the services and resources tables are unchanged.

**6. Supabase CLI runner (§3.2).** Restart the cluster with `listen_addresses='127.0.0.1'`, and give `postgres` the right Supabase gives it: `GRANT CREATE ON DATABASE <db> TO postgres`. Then work from an **empty scratch folder**, not the repository, so no `config.toml` or linked project can be picked up:
1. Create `supabase/migrations/` in it, containing copies of the migration files.
2. Run `supabase migration list`, `supabase db push --dry-run` and `supabase db push --yes`, each with `--remote="postgresql://postgres@127.0.0.1:55433/<db>?sslmode=disable"`.
3. Check that the CLI prints `Target: custom Postgres (127.0.0.1:55433)`.
4. Check `supabase_migrations.schema_migrations`.

The CLI does not accept a Unix-socket URL.

**7. Clean up:** `pg_ctl -D "$PGTEST/data" -m fast stop && rm -rf "$PGTEST"`.

### 3.2 Supabase CLI runner (local, 21 December 2026)

The real runner was tested with Supabase CLI 3.5.0 and `--remote=postgresql://postgres@127.0.0.1:<port>/<db>`, against a separate throwaway cluster listening on 127.0.0.1 only.

- The CLI ran in a scratch directory containing byte-identical copies of the migration files only: no `config.toml`, no linked project ref, and no hosted project involved. The CLI reported the target as `custom Postgres (127.0.0.1:…)`.
- On Supabase, `postgres` can create schemas in its database. The disposable database was given the same right (`GRANT CREATE ON DATABASE`) so the CLI could create `supabase_migrations`.

| Scenario | Result |
|---|---|
| F1. Hosted-like: the initial migration pushed by the CLI, then PR #34's SQL by hand (the state of hosted dev) | `migration list` and `db push --dry-run` show only `20261221000000`, and the dry run changes nothing. The push applies it and records version `20261221000000`, name `reconcile_resource_content_fields`. Public schema, privileges and rows unchanged; no session left in a transaction; a second push reports up to date; 34/34 |
| F2. Fresh database, both migrations in one push | Applied in order, both recorded; 34/34 and 127/127 |
| F3. Hosted-like with an extra anon `INSERT` grant | Push fails with the migration's `[before]` message. Nothing recorded in history, schema, privileges and rows unchanged, no open transaction. After the grant is revoked, the retry applies cleanly |
| F4. Fresh history with a conflicting index name | Push fails; no column added; not recorded |

**Transaction handling observed:**
- The CLI stores the file as 4 statements: `BEGIN`, `SET LOCAL`, `DO`, `COMMIT`.
- The file's own transaction makes the change all-or-nothing.
- A failed migration leaves no history row, so it is retried on the next push.

**Testing environment limitations:**
- Local only. The PostgreSQL 17.12 binaries come from the `@embedded-postgres` npm package, not the Supabase Docker image. Supabase's own extensions, roles and `auth` schema are replaced by `supabase_local_shim.sql` (only what the schema uses).
- Hosted equivalence rests on the read-only comparison (privilege snapshot 9/9, column, index and policy definitions). It does not rest on running against hosted dev.
- The CLI was pointed at a database URL. The hosted path (`--remote=<project ref>`, pooler or direct connection, the hosted `postgres` role's real attributes) has not been exercised. Its first real use is the approved `db push --dry-run` against dev (§15).
- The `MAINTAIN` privilege check needs PostgreSQL 17 (hosted dev is 17.12).
- C35–C37 index states are simulated by a catalogue update. C34 is a real failed concurrent build.

## 4. Service catalogue (hybrid)

### 4.1 Split of responsibility

| Field | Source | Notes |
|---|---|---|
| UUID | `services.id` | Used only on the server (booking) |
| Slug | `services.slug` | Route key; joins DB rows to static rich content |
| Title | `services.title` | Was `name` in code |
| Category | `services.category` | MUST be one of `compliance-quality`, `training-systems-resources`, `capability-advisory` to get a label and filter |
| Summary | `services.description` | Card text, search, metadata |
| Published | `services.is_published` | Public queries return published only |
| `icon`, `introduction`, `audience`, `inclusions`, `benefits`, `outcome` | Code: `features/services/services.ts`, keyed by slug | Stays static (no schema change) |
| Category labels, How It Works, services FAQ, detail highlights | Code | Page copy, not per-service data |
| Homepage summaries | Code: `features/home/home.ts` | Homepage keeps its own card order and wording for the six known services |

> **Editing limitation (explicit).** Under the hybrid design an administrator can create a service and edit its **title, summary, category and publication** only. The icon, introduction, audience, inclusions, benefits and outcome of the six existing services are **not editable from the admin portal**: changing them is a code change and a deployment. A service created in the admin portal shows no rich detail blocks at all (§4.2). The client plan asks for "Services/Content Management: update service content". *Decision D1:* the client confirms this limitation, or approves database-editable detail content (six content columns, a separate migration).

### 4.2 Services without static rich content

A service created later in the database has no entry in the static map. It MUST render without invented content:

- **Card:** title, category label (if known), summary. Icon: a neutral, non-textual placeholder glyph defined once in code (presentation only).
- **Detail page:** breadcrumb, title, category label, summary as the introduction, and the existing "Request Consultation" button and generic highlights. The audience, inclusions, benefits and outcome blocks are **omitted**, not filled.
- **Unknown or NULL category:** listed under "All" only, with no category label.
- Never an error and never a 404 for a published service.

### 4.3 Ordering: `sort_order` vs deterministic slug order

| | Explicit `sort_order` column | Deterministic code order (proposed) |
|---|---|---|
| Schema change | Yes (both tables, plus seed values) | No |
| Admin can reorder | Yes, if the UI exposes it | No |
| Preserves current Figma order | Only if seeded correctly | Yes, by construction |
| New items | Need a value or a default | Appear after known items, by title then slug |

**Proposed:** no `sort_order` now. Code holds `SERVICE_ORDER` (the six slugs in current `services.ts` order) and `RESOURCE_ORDER` (the seven slugs in current `resources.ts` order). Sorting rule: known slugs by their index, then unknown slugs by `title` (case-insensitive), then `slug`. This is deterministic even though all seven hosted resources share one `created_at`. Add `sort_order` only if the client asks for admin-controlled ordering (*Decision D2*).

### 4.4 Types

```ts
// features/catalogue/types.ts (proposed)
export type ServiceCategorySlug = "compliance-quality" | "training-systems-resources" | "capability-advisory";

export interface ServiceRow {            // exact columns selected; never select("*")
  id: string; slug: string; title: string;
  description: string | null; category: string | null; is_published: boolean;
}

export interface CatalogueService {      // what UI components receive
  slug: string;
  name: string;                          // services.title
  summary: string;                       // services.description ?? ""
  category: ServiceCategorySlug | null;  // null when unknown or NULL
  icon: string | null;                   // static map, else null (UI uses placeholder)
  detail: ServiceRichContent | null;     // static map, else null
}

export interface ServiceRichContent {
  introduction: string; audience: string;
  inclusions: readonly string[]; benefits: readonly string[]; outcome: string;
}
```

## 5. Resource catalogue

### 5.1 Mapping

| DB column | Frontend `Resource` field | Rule |
|---|---|---|
| `id` | (server only) | Used for saved resources and enquiries |
| `slug` | `slug` | Route key |
| `title` | `title` | Required |
| `description` | `summary` | NULL → `""` |
| `category` | `category` | MUST be one of `compliance`, `llnd`, `tas-assessment`, `validation-moderation`, `staff-capability`; otherwise the row is treated as invalid (§5.3) |
| `resource_type` | `type` | MUST be one of `toolkit`, `template`, `pack`, `program`, `resources`; otherwise invalid |
| `meta` | `meta` | NULL → `""` (card meta line hidden when empty) |
| `featured` | `featured` | Only a published featured row is used |
| `sections` | `sections` | Parsed per §5.2; NULL → `null` (page falls back to "How to access") |
| `preview_slot` | `previewSlot` | Boolean |
| `is_published` | (filter) | Public queries: `= true` only |

### 5.2 `sections` JSON

```ts
export type ResourceSection =
  | { heading: string; bullets: readonly string[] }   // 1..20 non-empty bullets
  | { heading: string; body: string };

// Valid: NULL, or an array of 1..10 objects, each with a non-empty string
// `heading` (≤150) and EXACTLY one of `bullets` (array of non-empty strings,
// each ≤300) or `body` (non-empty string ≤2000). No other keys.
export function parseSections(value: unknown): readonly ResourceSection[] | null | "invalid";
```

Hosted data conforms (verified: 2 arrays of 3 sections, 5 NULL; equal to the static data).

### 5.3 Behaviour

| Situation | Overview / explorer | Detail page | Featured slot |
|---|---|---|---|
| Resource slug missing | — | `notFound()` (404) | — |
| Resource unpublished | Not listed | `notFound()`, the same response as missing (reveals nothing) | Not shown |
| No published resources | Existing "no results" state with a neutral message | — | Hidden |
| Query fails | "Resources are temporarily unavailable" state; no cards; no static fallback | Same message, **not** a 404 | Hidden |
| Stored content invalid (bad category, type or `sections`) | The **whole list** result is `unavailable` (reason `invalid_data`): the "temporarily unavailable" state, never a shorter "complete" list and never an empty list. The error code and slug are logged | `unavailable` for that slug (not a 404, not a partial page) | Hidden |
| More than one featured (impossible with the index) | First by order rule | — | — |

The same table applies to services, except that a service with an unknown or NULL category is valid and shown under "All" only (§4.2). Invalid data is never reported as a successful empty or complete result: it is a data error to fix, and it is surfaced as unavailable.

### 5.4 Read interface (server-only, Binaya)

```ts
// features/catalogue/public.ts (proposed) — "server-only"
export type UnavailableReason = "not_configured" | "query_failed" | "invalid_data";
export type CatalogueResult<T> =
  | { status: "ok"; data: T }            // every row valid; data may be legitimately empty
  | { status: "unavailable"; reason: UnavailableReason };
export type CatalogueItemResult<T> =
  | { status: "ok"; data: T }
  | { status: "not_found" }              // missing or unpublished (indistinguishable)
  | { status: "unavailable"; reason: UnavailableReason };

export function listPublishedServices(): Promise<CatalogueResult<CatalogueService[]>>;
export function getPublishedService(slug: string): Promise<CatalogueItemResult<CatalogueService>>;
export function listPublishedResources(): Promise<CatalogueResult<CatalogueResource[]>>;
export function getPublishedResource(slug: string): Promise<CatalogueItemResult<CatalogueResource>>;

// For other server modules only (booking, saved resources, enquiries).
export function resolvePublishedServiceId(slug: string): Promise<CatalogueItemResult<string>>;
export function resolvePublishedResourceId(slug: string): Promise<CatalogueItemResult<string>>;
```

Implementation rules:

- **Published-only:** every public query (lists, detail, featured, resolvers) uses `createIsolatedSupabaseClient()` (cookie-less) and `.eq("is_published", true)`, with explicit column lists. RLS hides unpublished rows from anon and clients anyway, but the explicit filter keeps the result the same for an administrator's browser. The featured slot is `featured = true AND is_published = true`. An unpublished featured resource is valid stored data (§3) and simply shows no featured slot; it is not an error.
- Caching follows Next 16 Cache Components (`node_modules/next/dist/docs/01-app/01-getting-started/08-caching.md`, `09-revalidating.md`): an inner `"use cache"` function with `cacheTag("catalogue:services")` or `cacheTag("catalogue:resources")` and a `cacheLife` profile. It **throws** on failure so failures are never cached. An outer wrapper converts the throw into `unavailable`.
- W6-B1 admin mutations call `updateTag(...)`.
- *To verify during implementation:* that the cookie-less client does not read `Date.now()` inside a prerender (the PR #35 failure mode), and how a build-time query failure should behave. Proposed: fail the build rather than prerender an "unavailable" shell.
- Client components (`ServicesExplorer`, `ResourcesExplorer`) receive data as props and stop importing the static arrays. `generateStaticParams` uses the published list. Unknown slugs render on demand.

## 6. Contact enquiry

**Current (verified):** fields `firstName`, `lastName`, `email`, `subject`, `message` (`features/enquiries/validation.ts:8`). Record `source: "contact-page"` (`features/enquiries/store.ts:14–16`), which the trigger maps to `contact_page` (M:307). The store currently returns `null`.

**Allowed insert columns (M:524):** `source`, `first_name`, `last_name`, `email`, `subject`, `message`. Prohibited: `id`, `user_id`, `status`, `created_at`, `resource_*`. The insert MUST NOT request rows back (`.select()`), because anon has no SELECT on `enquiries`.

**Ownership:** `user_id` = the signed-in user or NULL, set by the trigger (M:317). Status `new` is set by the trigger (M:434).

### 6.1 Service interest (US8 — original requirement)

**Requirement (verified in `week-5.docx`).** US8 – Select a Service, Epic E2: *"Given a visitor is completing the enquiry form, When the visitor selects the service they are interested in, Then the selected service should be recorded as part of the enquiry."* Prokash's functional requirements: *"The system should allow visitors to choose the type of service that they are interested in when filling out the form and validate it prior to submission."* This is an existing requirement, not a new feature. (The client plan's Contact field list omits it; the user stories take precedence.)

The current form has no service field, and `enquiries` has no column for it.

**Preferred proposal: Option B, nullable `enquiries.service_id`. It is a separate migration needing its own approval, and is NOT part of the reconciliation migration.**

| | B. Nullable service reference (preferred) | A. Documented subject mapping (fallback) |
|---|---|---|
| Schema | `service_id uuid NULL REFERENCES public.services(id) ON DELETE SET NULL`, index, `service_id` added to the anon/authenticated INSERT column grant, BEFORE INSERT check "published service only" (like M:397, same error `22023`), `service_id IS NULL` when `source = 'resource'` | None |
| Browser sends | `service` slug (optional) | `service` slug (optional), used only to prefill `subject` |
| Server | Resolves the slug with `resolvePublishedServiceId`; unknown or unpublished → field error | Same validation; no storage beyond the subject text |
| Meets US8 "recorded as part of the enquiry" | Yes, as data | Only as free text that the visitor can edit away |
| Supports US18 (interest in services) | Yes | No |

Rules for B:
- The field is optional: whether a visitor must choose a service is a client question, *Decision D3b*.
- The browser never sends a UUID.
- `subject` remains required (M:93).
- Admin and client reads show the service title through the join, which is NULL if the service was later deleted.

Before approval, the migration must be tested locally the same way as §3.1, including the widened INSERT grant.

**Pending approval (original requirements, not designed here):** US16 new-enquiry email notification to a client-approved address (*Decision D11*); US17 acquisition source (*Decision D12*).

## 7. Consultation booking

| Item | Contract |
|---|---|
| Browser sends | `service` (slug), `firstName`, `lastName`, `email`, `phone` (optional), `preferredDate` (`YYYY-MM-DD`), `message` (optional) — unchanged |
| Server validation | Existing `validateBooking` (`features/consultations/validation.ts`), re-run in the Server Action |
| Service | `resolvePublishedServiceId(slug)`: `not_found` → field error "Please select a service."; `unavailable` → result `unavailable` (nothing saved). Service options come from `listPublishedServices()`, not the static array |
| Date | Required. Range (`todayInSydney()` + 1) to (+183 days) in Australia/Sydney (`bookingDateRange`). Stored as `DATE` with no time zone |
| Optional fields | Empty `phone` or `message` → `NULL` |
| Insert columns (M:526) | `service_id`, `first_name`, `last_name`, `email`, `phone`, `preferred_date`, `message` |
| Prohibited | `id`, `user_id`, `status`, `created_at` |
| Database derives | `user_id` = session or NULL (M:394); published-service check (M:397–403); `status = 'pending'`, `created_at` (M:432–436) |
| Insert call | No `.select()` (anon has no SELECT) |
| Success summary | Service name from the resolved published service, not the static file |

Race: if a service is unpublished between resolution and insert, the trigger rejects it (SQLSTATE `22023`), and the user gets a field error.

## 8. Resource enquiry

| Item | Contract |
|---|---|
| Who | Authenticated, email-confirmed user (`requireUser()`); the database also requires `auth.uid()` (M:320) |
| Browser sends | `resourceSlug` only |
| Server inserts | `{ source: "resource", resource_slug }` through the user's cookie client. No `resource_id`, title, name, email, subject, message, `created_at` |
| Database derives | Published resource id, slug and title (M:325–356); name and email from the profile; default subject and message (M:361–367); `user_id`; `status = 'new'`; `created_at` |
| Guest | No Server Action call. The dialog shows "Log in to send an enquiry" with a link to `/login` (return URL is a known gap, `docs/AUTH_INTEGRATION.md`) |
| Errors | `22023` (resource unavailable) → "This resource is not available"; `42501` → treat as signed out; other → `error` |

`ResourceEnquiryRecord.createdAt` and `resourceTitle` (`features/resources/enquiryStore.ts:8–12`) are removed from the record, because `created_at` and `resource_title` are not insertable (M:524).

**Separate, unresolved (pending approval):** guest free-resource access — US11 (download the RTO Compliance Health Check after submitting the required information), US12 (only client-approved fields, such as name and email, mandatory), and the client plan's "enquiry/download action depending on resource type". It is not designed here and keeps its pending status (*Decision D9*). No download mechanism, file storage or lead table exists. The signed-in resource enquiry above does not satisfy it.

## 9. Client portal

All functions call `requireUser()` first and query with the user's own cookie client, so RLS applies. Results are typed:

```ts
export type PortalResult<T> = { status: "ok"; data: T } | { status: "unavailable" };

export interface ClientProfile { firstName: string; lastName: string; email: string; organisation: string } // email read-only
export interface ClientEnquiry {
  id: string; source: "contact_page" | "resource"; subject: string; message: string;
  resourceSlug: string | null; resourceTitle: string | null;
  status: (typeof ENQUIRY_STATUSES)[number]; createdAt: string;
}
export interface ClientConsultation {
  id: string; serviceName: string | null;   // via service_id → services.title; NULL if the service is unpublished or deleted
  preferredDate: string | null; phone: string | null; message: string | null;
  status: (typeof CONSULTATION_STATUSES)[number]; createdAt: string;
}
export interface ClientSavedResource {
  id: string;                    // the saved row's id (used for Remove)
  resourceSlug: string | null;   // NULL when the resource is unpublished or deleted (RLS hides it)
  title: string | null;          // NULL in the same case: never show a stale title
  category: string | null;       // database category slug, NULL in the same case
  savedAt: string;
}
```

| Operation | Contract |
|---|---|
| Read profile | `profiles` select `first_name, last_name, email, organisation` where `id = user.id` |
| Update profile | Update `first_name`, `last_name`, `organisation` only (grant M:519). Trim; empty organisation → NULL; empty name → NULL (DB rejects blank). `email`, `role`, `id` are never sent; the trigger blocks them anyway (M:183–204) |
| Enquiries | `enquiries` where `user_id = user.id`, newest first |
| Consultations | `consultation_requests` where `user_id = user.id`, newest first, joined to `services(title)`. Note: RLS hides unpublished services from clients, so the name can be NULL. UI shows "Service no longer listed" |
| Saved list | `saved_resources (id, created_at)` with an embedded `resources(slug, title, category)` (left join), newest first |
| Save | Server resolves the slug with `resolvePublishedResourceId`; inserts `{ resource_id }` (`user_id` defaults to `auth.uid()`). A unique violation (`23505`) is treated as already saved (idempotent) |
| Remove | Delete **by `saved_resources.id`**, never by slug: `DELETE … WHERE id = <saved row id>` through the user's session. The delete policy checks only ownership (M:689–692), so a user can remove their own saved item even after the resource was unpublished or hidden. Another user's id matches no row (0 rows, reported as `not_found`) |
| Unpublished saved item | The saved row is still returned (owner can read it), but the embedded resource is NULL because RLS hides unpublished resources from clients. The list shows a neutral "This resource is no longer available" entry with a Remove button: no title, slug, category or other hidden content is exposed, and there is no link |
| Empty vs failed | `ok` with `[]` → empty state. `unavailable` → error state. Never sample data outside local development (PR #23 already does this) |

## 10. Administrator

All functions call `requireAdmin()` (S5, `public.is_admin()`) and use the admin's cookie client, so RLS enforces admin access again.

```ts
export interface AdminClientRow { id: string; firstName: string | null; lastName: string | null; email: string | null; organisation: string | null; createdAt: string }
export interface AdminEnquiryRow extends ClientEnquiry { firstName: string; lastName: string; email: string; userId: string | null }
export interface AdminConsultationRow extends ClientConsultation { firstName: string; lastName: string; email: string; userId: string | null }

export type Page = { page: number; pageSize: number };                           // page >= 1, 1 <= pageSize <= 100
export type PageOf<T> = { rows: T[]; total: number };
export function listClients(page: Page): Promise<PortalResult<PageOf<AdminClientRow>>>;   // profiles where role = 'client'
export function listEnquiries(page: Page): Promise<PortalResult<PageOf<AdminEnquiryRow>>>;
export function setEnquiryStatus(id: string, status: EnquiryStatus): Promise<"ok" | "not_found" | "invalid" | "unavailable">;
export function listConsultations(page: Page): Promise<PortalResult<PageOf<AdminConsultationRow>>>;
export function setConsultationStatus(id: string, status: ConsultationStatus): Promise<"ok" | "not_found" | "invalid" | "unavailable">;
```

- **Bounded reads (added 28 December 2026, from the PR #39 and #41 review).** Every admin list is paginated: newest first with `id` as a tie-breaker, `.range()` per page, and `count: "exact"` for `total`. `pageSize` is capped at 100. No function loads a whole table.
- **Explicit columns (same date).** Admin reads name their columns, never `select("*")`:
  - enquiries: `id, user_id, source, resource_slug, resource_title, first_name, last_name, email, subject, message, status, created_at`;
  - consultation requests: `id, user_id, service_id, first_name, last_name, email, phone, preferred_date, message, status, created_at, services(title)`;
  - profiles: `id, first_name, last_name, email, organisation, created_at`.
  A column added later is then exposed only after review. Rows are validated as in §9, and an invalid row makes the result `unavailable`.
- **Results, not exceptions.** Admin functions return `PortalResult` or the status-update union; they do not throw to the page. `requireAdmin()` still redirects non-admins before any query.
- **Status updates:** validate `id` as a UUID and `status` against the enum before calling; update the `status` column only (grant M:531). Use `.select("id")` on the update so that "0 rows" maps to `not_found` (admins can SELECT). Any status-to-status transition is allowed (no workflow rules approved).
- **Catalogue management (Binaya, W6-B1, design only — not part of W5-B2):** bounded fields only — services: `title`, `slug`, `description`, `category`, `is_published`; resources: those plus `resource_type`, `meta`, `featured`, `sections`, `preview_slot`. No `select("*")`. Slugs match `^[a-z0-9]+(?:-[a-z0-9]+)*$`.
- **Featured changes must be atomic.** Two separate client calls (clear the old row, then set the new one) can leave no featured resource, or fail on the unique index. W6-B1 MUST use a single database function call. **Correction (29 December 2026):** the single statement proposed here earlier, `UPDATE public.resources SET featured = (slug = p_slug) WHERE featured OR slug = p_slug`, is **not safe**: PostgreSQL checks the non-deferrable `resources_one_featured_idx` row by row, so it fails with `unique_violation` whenever the new row is stored before the old one (reproduced on PostgreSQL 17.12). Every UPDATE writes a new row version, so the most recently featured resource is usually stored last and switching to an older resource usually fails; editing the target first can make the same statement succeed. `supabase/verification/featured_update_order.test.sql` reproduces this on a temporary table (no real table is touched). The W6-B1 proposal is `public.set_featured_resource(p_slug text)`: SECURITY INVOKER, executable by `authenticated`, requires `is_admin()`, takes a transaction-scoped advisory lock, then clears the old row and sets the new one in the same transaction (branch `feature/w6-binaya-catalogue-admin`, `docs/CATALOGUE_ADMIN.md`). It adds an EXECUTE grant and needs its own review. Until then no application code changes `featured`.
- **Unpublishing a featured resource (W6-B1 recommendation):** clear `featured` in the same UPDATE. The database still allows an unpublished featured row (§3); it is simply never shown.

## 11. Ownership

| Area | Owner | Consumes |
|---|---|---|
| Migrations, reconciliation, seed design, `features/catalogue/*` (types, public reads, resolvers), this document; catalogue management (CRUD) and featured-resource management in W6-B1 | **Binaya** | — |
| W5-P4 catalogue inventory; contact, consultation and resource-enquiry adapters (`features/enquiries/store.ts`, `features/consultations/store.ts`, `features/resources/enquiryStore.ts`); admin client, enquiry and consultation read and status adapters | **Prokash** | §6–8, §10, resolvers |
| Public catalogue UI wiring (services and resources pages, explorers, featured slot); client portal data; profile and saved-resource functionality | **Utsab** | §4–5, §9 |
| Administrator UI; Contact form fields and UI validation (including service interest if approved) | **Shahim** | §2.2 labels, §6, §10 |
| Independent migration and contract review; integrated testing | **Regan** | everything |

## 12. Seed design

**File:** `supabase/seed/catalogue.dev.sql`. It is not a migration, and it is never run by `supabase db push` (the CLI's default seed path is `supabase/seed.sql`). It is generated from `features/services/services.ts` and `features/resources/resources.ts` at `9d484c3`, not retyped. PR #34's `ON CONFLICT … DO UPDATE` seed is not reused.

Rules:
- **Insert-only:** `ON CONFLICT (slug) DO NOTHING`. An existing slug keeps its id, values, timestamps, publication and featured state. Nothing is updated or republished.
- **Featured conflict:** if another resource is already featured while the featured seed resource (`compliance-starter-kits-for-new-rtos`) does not exist yet, the seed raises *"Featured conflict: … Nothing was inserted"* and rolls back. It never silently drops or moves the featured flag. If the starter kit already exists in any state, it is left exactly as it is.
- **Reporting:** for every seed slug that already exists, it lists the fields that differ from the candidate content, including "unpublished" (*"resource tas-templates exists and differs from the candidate seed in: title, category, meta, preview_slot (left unchanged)"*), and never overwrites them. It then prints how many services and resources were inserted and how many were already present.
- **Target:** a local disposable database, or `future-path-studio-dev` only with explicit approval. Never production. Needs the reconciliation migration first; without it the seed fails and inserts nothing.

Local results (21 December 2026, the same environment as §3.1):

| Test | Result |
|---|---|
| Fresh seed | 6 services and 7 resources inserted; all published; starter kit featured; 2 with sections; 1 with a preview slot |
| Second run | 0 inserted; no duplicates; ids and `created_at` unchanged; snapshot identical; no differences reported |
| Re-run after admin-style edits (a service retitled and unpublished; the starter kit edited, unpublished and unfeatured; a resource's meta and sections cleared and unpublished) | Snapshot and ids identical: nothing republished, re-featured or restored |
| Deliberately modified content under 2 more seed slugs | Every difference reported field by field (5 rows in total); ids, values and publication unchanged |
| Hosted-equivalent state (7 resources equal to the seed, no services) | 6 services inserted, 0 resources, no differences reported, resource rows byte-identical |
| Another resource featured, starter kit absent | Conflict reported. No partial writes: 0 services, only the pre-existing resource, snapshot identical |
| Starter kit present (unpublished, unfeatured), another resource featured | Starter kit untouched; the 6 other resources inserted |
| Seed before the reconciliation migration | Fails; nothing inserted |

**Effect expected on hosted dev (verified by read-only comparison, not executed):**
- **Resources:** all seven slugs exist with values equal to the seed, so the resource insert would be a no-op.
- **Services:** six services would be inserted, because the table is empty.

**Content approval.** Matching the current website does not prove client approval.

| Content | Status | Evidence |
|---|---|---|
| Six service names, three service categories, five resource categories | In the client plan's scope | Client plan §D, §F. The plan says "Training & Assessment Strategy Development"; the code says "Training & Assessment Strategy (TAS) Development" (*Decision D5*) |
| Service summaries and rich detail copy | **Awaiting client confirmation** | From the Figma design; no written sign-off |
| Seven resource titles, summaries, meta, sections | **Awaiting client confirmation** | The Week 4 report notes that some resource descriptions need client approval |
| Services FAQ answers | **Draft** (`approved: false`) | Not seeded; stays in code |
| Development test fixtures (accounts, enquiries, bookings) | **Not seeded** | Synthetic `example.com` data only, created inside rolled-back test transactions |

Production seeding is out of scope until the client approves the copy (*Decision D6*).

## 13. Error handling

| Layer | Rule |
|---|---|
| Public catalogue | `unavailable` → visible "temporarily unavailable" state; never static or fictional fallback; never cached |
| Forms (Server Actions) | Keep existing result unions (`idle`, `invalid`, `unavailable`, `error`, `success`). `unavailable` only when Supabase is not configured; `error` for database or network failures |
| Known SQLSTATEs | `22023` → "not available" (resource or service); `23505` on save → already saved; `42501` → not permitted (treat as signed out on client paths); `23514` → invalid input (log; generic error) |
| Logging | `console.error("<area> failed", code)` only |

## 14. Acceptance criteria

**Migration**
1. On a fresh local database: initial schema + reconciliation → the four columns and two indexes exist with the exact definitions; `privilege_snapshot.sql` shows no grant change.
2. On a database seeded with an incompatible definition (for example `featured` nullable, or `sections` as `json`) → the migration fails and nothing changes.
3. On a database with two featured rows → it fails with the documented message. An unpublished featured row is accepted, unchanged and hidden from anon and clients. A generated or identity column, or an invalid, unready or non-live index, is rejected.
4. On hosted dev: `supabase db push --dry-run` lists only this file. After an approved push, a read-only snapshot equals the pre-push snapshot, plus one history row.
5. `rls_policies.test.sql` and `rls_gap.test.sql` still pass.

**Catalogue**
6. Public lists return published rows only, also when the request carries an admin session (test with an admin cookie).
7. The six services keep their current copy, order and detail sections; a seventh DB-only service renders with no rich blocks and no error.
8. Unpublished and missing slugs give identical 404s; a query failure shows the unavailable state, never static records.
9. Invalid `sections`, category or type → the list result is `unavailable` (`invalid_data`), never `ok` with fewer or zero rows; the error is logged (unit tests with malformed JSON).
10. Ordering is deterministic with identical `created_at` values.

**Submissions**
11. Contact, booking and resource enquiries send only the allowed columns (unit tests on the insert payload); `status`, `user_id` and `created_at` are never present.
12. Booking rejects unknown or unpublished service slugs and dates outside the Sydney window.
13. Resource enquiry: a guest gets the login prompt with no network write; a signed-in user's row has the database-derived title, name and email.

**Portal and admin**
14. A client sees only their own rows (two-client RLS test on dev); profile updates cannot change `email` or `role`.
15. Save works by published slug (resolved on the server); saving an unpublished resource fails; saving twice is idempotent. Remove works by saved-row id, including after the resource is unpublished, without exposing its content; another user's id removes nothing.
16. Admin status updates accept only enum values; a non-admin gets a redirect and a 0-row database result.
17. Empty and failed reads are distinguishable in every portal and admin list.

## 15. Integration order

1. Regan reviews this contract and the migration (no code depends on unapproved parts).
2. Binaya: reconciliation migration (local tests and local CLI runner done → approved `db push --dry-run` against dev → approved push to dev).
3. Binaya: `features/catalogue/*` types, mapping, validation and resolvers, with unit tests; approved dev seed for services.
4. In parallel after step 3's types land: Utsab (public catalogue UI, portal data, profile, saved resources), Prokash (submission and admin adapters), Shahim (labels, admin UI against §10 types).
5. Regan: integrated testing against dev (§14).
6. W6-B1: catalogue CRUD and atomic featured change.

## 16. Decisions requiring approval

| # | Decision | Who | Status |
|---|---|---|---|
| D1 | Hybrid services: admins cannot edit rich detail copy (§4.1), or database-editable content | Client | Open |
| D2 | Admin-controlled ordering (`sort_order`) or code order | Client / team | Open (code order proposed) |
| D3 | US8 service interest: Option B `enquiries.service_id` | Team (Regan), then client | **Requirement confirmed (US8). Option B preferred; separate migration awaiting approval** |
| D3b | Whether choosing a service is mandatory on the Contact form | Client | Open |
| D4 | Optional `sections` array and featured-must-be-published CHECK constraints | Team (Regan) | Open |
| D5 | Service name "Training & Assessment Strategy (TAS) Development" vs the plan's wording | Client | Open |
| D6 | Approval of catalogue copy; production seeding | Client | Open |
| D7 | Status labels: US15 "New, Contacted, Closed" vs database `new`/`in_progress`/`resolved`; the client plan's chip list | Client | Open (database values fixed) |
| D8 | ~~Show or hide unpublished saved items~~ | — | Resolved: shown as "no longer available" with Remove, no hidden content (§9) |
| D9 | US11/US12 guest free-resource access (checklist download, name and email only) | Client | **Pending approval** |
| D10 | Who owns the one existing admin profile on hosted dev (not identified by the read-only audit) | Team | Open |
| D11 | US16 new-enquiry email notification and recipient address | Client | **Pending approval** |
| D12 | US17 acquisition source (fields and options) | Client | **Pending approval** |

## Appendix A — Migration and verification

- `supabase/migrations/20261221000000_reconcile_resource_content_fields.sql`
- `supabase/verification/reconcile_resources.test.sql`
- `supabase/verification/featured_update_order.test.sql` (why featured changes need clear-then-set; §10)

## Appendix B — Development seed

`supabase/seed/catalogue.dev.sql`
