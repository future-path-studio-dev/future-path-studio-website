# Catalogue administration (W6-B1): server layer and atomic featured resource

**Status: LOCAL branch `feature/w6-binaya-catalogue-admin`, awaiting review.**
- Stacked on `feature/w5-binaya-catalogue-read`. It depends on PR #37's resource columns.
- Nothing has been applied to any hosted database. The featured-resource function is a migration (`supabase/migrations/20261230000000_set_featured_resource.sql`) that depends on PR #37's resource migration; it stops with a clear error if that is missing.

Prepared 29 December 2026 by Binaya.

## 1. What this adds

| File | Purpose |
|---|---|
| `features/catalogue/adminValidation.ts` | Validation of admin input for services and resources. The rules **match the public read layer exactly**: an admin can never save a row that would make the public list "unavailable". |
| `features/catalogue/admin.ts` | `getCatalogueAdmin()` (calls `requireAdmin()`, then the admin's cookie client) and `createCatalogueAdmin(client)`. Provides: bounded lists that include drafts, create, update, publish/unpublish, delete, and the atomic featured change. Returns typed results and never throws |
| `supabase/migrations/20261230000000_set_featured_resource.sql` | `public.set_featured_resource(p_slug)`: SECURITY INVOKER, admin-only, uses an advisory lock, clears then sets in one transaction |
| `supabase/verification/featured_resource.test.sql` | 18 SQL checks |
| `tests/unit/catalogue/adminValidation.test.ts` | 9 tests, including "every accepted input passes the public mapper" |

**Result type** (for Shahim's admin UI): `ok | invalid (field errors) | not_found | slug_taken | must_unpublish | forbidden | unavailable`.

## 2. Rules

- **Identity and privilege.**
  - `requireAdmin()` runs the database role check (S5), then the admin's cookie client is used, so RLS (`is_admin()`) enforces admin access a second time.
  - No service-role key.
- **Columns.** Explicit lists only.
  - Services: `slug`, `title`, `description`, `category`, `is_published`.
  - Resources: the same, plus `resource_type`, `meta`, `sections`, `preview_slot`.
  - `featured`, `id` and `created_at` are never written from input.
- **Slugs are immutable** after creation. Pages, the static rich content, the proxy 404 check, saved resources and enquiry history are all keyed by slug. A rename is "create new, unpublish old".
- **Unpublishing a resource clears `featured` in the same UPDATE**, as recommended in DATA_CONTRACT.md §10.
- **Delete requires unpublishing first** (`must_unpublish`).
  - Deleting a resource cascades to every client's saved entry for it.
  - Enquiries keep their copied slug and title; consultations keep a NULL service.
  - Prefer unpublishing.
- **Pagination.** `pageSize` is at most 100, sorted newest first with the slug as tie-breaker, and the total comes from `count: "exact"`.
- **Logging.** Error codes only.

## 3. Featured resource: the documented single UPDATE is unsafe

DATA_CONTRACT.md §10 proposed `UPDATE resources SET featured = (slug = p_slug) WHERE featured OR slug = p_slug`.

**On PostgreSQL 17.12 it fails** with `unique_violation` on `resources_one_featured_idx` whenever the new row is physically before the old one: unique indexes are checked row by row. Whether it fails depends on storage order, so it would fail intermittently in production.

**`set_featured_resource()` instead:**
1. requires `is_admin()`, otherwise raises 42501;
2. takes `pg_advisory_xact_lock`;
3. clears the old row, then sets the new one.

| Check (disposable database) | Result |
|---|---|
| SQL suite | 18/18. Includes the order that breaks the single UPDATE, drafts and unknown slugs (`not_found`, nothing changed), explicit clear, and client/anon refused |
| Two admins racing, 400 concurrent changes, **without** the lock (clear + set) | 188 failed |
| Same race **with** `set_featured_resource()` | **0 failed**, exactly one featured row afterwards |

## 4. Catalogue consistency after publishing and unpublishing

The public reads, the proxy 404 check and the write resolvers are **uncached** (CATALOGUE_READ_HANDOFF.md §6), so every change is visible on the next request. The integration test shows this:
- a draft is invisible;
- after publishing, it appears in `listPublishedResources()` on the next call;
- after unpublishing, it disappears, and its featured flag is cleared.

**Cache invalidation, for when caching is added (W6, separate decision).**
- Cache only the four public `list*` / `get*` reads, using `use cache` + `cacheTag("catalogue:services" | "catalogue:resources")`. Never cache `resolve*` or the proxy check.
- Every mutation in `admin.ts` then calls `updateTag(...)` for its table.
- **Limitation:** changes made outside the app (SQL editor, dashboard, seed) do not call `updateTag`. They stay stale until `cacheLife` expires, so a short `cacheLife` (for example 5 minutes) is needed, plus a documented "revalidate" step in the hosted runbook.
- Until that decision is made, nothing is cached and no invalidation code exists.

## 5. Verification (29 December 2026, local only)

- **Unit:** 9 new tests. The full suite passes (see the branch report).
- **Integration** (real supabase-js → PostgREST 16.8 → PostgreSQL 17.12 with RLS; fake Auth issuing real JWTs; synthetic data): **8/8**.
  - The client is refused on create (`forbidden`), feature (`forbidden`), publish (RLS: 0 rows, `not_found`) and delete. Nothing changed.
  - Admin: draft → publish → visible to the public on the next request.
  - Duplicate slug gives `slug_taken`; invalid input gives `invalid`.
  - Bounded list with total; `pageSize` 1000 refused.
  - Featured is atomic; unpublishing the featured resource clears it; drafts cannot be featured.
  - Update keeps the slug, and the public list stays valid.
  - Delete is refused while published, then succeeds, then returns `not_found`.
  - Services work the same way.

## 6. Ownership boundaries

| Owner | Responsibility |
|---|---|
| Binaya | This server layer, the featured function migration (after approval), the cache decision |
| Shahim | Admin UI. Calls `getCatalogueAdmin()` from its Server Actions and renders the result states |
| Regan | Review of the migration and this layer |
| Prokash | Unaffected (enquiry and consultation admin adapters are PR #39 / #41) |

## 7. Before merging

- Approve and move the proposal into `supabase/migrations/` after PR #37.
- Correct DATA_CONTRACT.md §10 (featured statement): done on the data-contract branch, **local commit**.
- Shahim confirms the result shapes.
