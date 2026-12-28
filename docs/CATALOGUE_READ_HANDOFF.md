# Catalogue read layer — team handoff (W5-B2)

**Owner:** Binaya. **Reviewer:** Regan. **Branch:** `feature/w5-binaya-catalogue-read`, rebased on `develop` at `c93a6de` (28 December 2026).

The authoritative rules are in `docs/DATA_CONTRACT.md`, added by PR #37 (open at the time of writing; read it on that branch until it merges). This document covers only how to use the code on this branch.

**Stable now:**
- the six functions;
- their types and result unions;
- their behaviour.

**Not stable:** anything marked *Decision* in the contract (§16) still needs client or team approval.

**Dependency.** Live reads need the four resource columns (`meta`, `featured`, `sections`, `preview_slot`):
- Hosted dev already has them.
- A fresh database gets them from PR #37's migration `20261221000000`.
- Until PR #37 merges, a database built from `develop` alone has no such columns. Resource reads then return `unavailable` / `query_failed`; they never fall back to anything.

---

## 1. The interface (`features/catalogue/public.ts`, server-only)

```ts
import {
  listPublishedServices, getPublishedService,
  listPublishedResources, getPublishedResource,
  resolvePublishedServiceId, resolvePublishedResourceId,
} from "@/features/catalogue/public";

type UnavailableReason = "not_configured" | "query_failed" | "invalid_data";
type CatalogueResult<T>     = { status: "ok"; data: T } | { status: "unavailable"; reason: UnavailableReason };
type CatalogueItemResult<T> = { status: "ok"; data: T } | { status: "not_found" } | { status: "unavailable"; reason: UnavailableReason };
```

| Function | Returns | Notes |
|---|---|---|
| `listPublishedServices()` | `CatalogueResult<CatalogueService[]>` | Current order of the six, then new ones by title and slug |
| `getPublishedService(slug)` | `CatalogueItemResult<CatalogueService>` | `not_found` for missing **and** unpublished (identical) |
| `listPublishedResources()` | `CatalogueResult<CatalogueResource[]>` | Current order of the seven, then new ones by title and slug |
| `getPublishedResource(slug)` | `CatalogueItemResult<CatalogueResource>` | As above |
| `resolvePublishedServiceId(slug)` | `CatalogueItemResult<string>` | **Server modules only.** For `consultation_requests.service_id` |
| `resolvePublishedResourceId(slug)` | `CatalogueItemResult<string>` | **Server modules only.** For `saved_resources.resource_id` |

**Result states:**
- `ok` with `[]` is a genuinely empty catalogue: show the existing "no results" state.
- `unavailable` means the result cannot be trusted. Show the "temporarily unavailable" state. Never show static records instead, and never present it as empty.

**What every call does:**
- **Waits for a real request.** It calls `connection()`, like `features/auth/session.ts`, so it never runs during a build or prerender.
- **No session.** It uses the cookie-less publishable-key client. There is no service-role key and no user session, so an administrator browsing the public site gets exactly what a visitor gets.
- **Published rows only.** It filters `is_published = true` and selects explicit columns only.
- **Invalid data fails the whole result.** A single invalid row (unknown resource category or type, malformed `sections`, a non-boolean flag, a bad slug or id) makes the whole list `unavailable` / `invalid_data`. The problem code and the public slug are logged.
- **Impossible slugs are short-circuited.** A slug that can never exist (uppercase, `/`, `..`, over 200 characters) answers `not_found` without a query.
- **Network errors are retried by the SDK.** supabase-js retries a failed GET after a network error 3 times (1 s, 2 s, 4 s). During an outage a page can therefore wait about 7 s before showing "unavailable". HTTP error responses are not retried, except 503 and 520.
- **Nothing is cached.** Every call reads the database, so publishing and unpublishing take effect on the next request.

## 2. For Utsab: public catalogue UI, portal, saved resources

**Types** (`features/catalogue/types.ts`):

```ts
interface CatalogueService {
  slug: string; name: string; summary: string;          // name/summary/category come from the database
  category: "compliance-quality" | "training-systems-resources" | "capability-advisory" | null;
  icon: string | null;                                   // static, by slug; null for a database-only service
  detail: { introduction: string; audience: string; inclusions: readonly string[];
            benefits: readonly string[]; outcome: string } | null;   // static, by slug; null → omit the blocks
}
type CatalogueResource = Resource;   // the existing type from features/resources/resources.ts, unchanged
```

**Passing data to client components:**
1. Call the function in a Server Component inside `<Suspense>`.
2. Branch on `status`.
3. Pass `data` as a prop to `ServicesExplorer` / `ResourcesExplorer`. They should stop importing the static arrays.
4. The helpers that read the static array today (`filterResources`, `getResource`, `getService`) need a variant that takes the list as a parameter.

No database id is in these types; keep it that way.

```tsx
async function ResourcesSection() {
  const result = await listPublishedResources();
  if (result.status === "unavailable") return <CatalogueUnavailable />;   // never static data
  return <ResourcesExplorer resources={result.data} />;                  // [] → existing empty state
}
// page: <Suspense fallback={<ResourcesExplorerFallback />}><ResourcesSection /></Suspense>
```

**Featured slot:**
- It is the resource with `featured === true` in the published list. The list contains published rows only.
- If the featured resource is unpublished, no resource has `featured === true`: hide the slot. This is not an error.
- "All" keeps today's rule: non-featured resources only.

**Service detail:**
- Render `detail` blocks only when `detail !== null`.
- A database-only service shows the title, the category label if `category` is not null, `summary` as the introduction, and the existing generic highlights.
- It shows no audience, inclusions, benefits or outcome blocks. Never invent them.

**Resource detail:** `sections` is already parsed and validated. `null` means "no designed sections"; the page falls back to "How to access".

**Detail routes: verified in a local Next 16 build.** The probe pages used for this were temporary and are not committed.
- Keep `generateStaticParams`, but return **params only** from the known slugs:

  ```ts
  import { RESOURCE_ORDER } from "@/features/catalogue/order";   // or SERVICE_ORDER
  export function generateStaticParams() { return RESOURCE_ORDER.map((slug) => ({ slug })); }
  ```

  Without `generateStaticParams`, the build fails: the shared layout's `usePathname()` becomes URL data outside `<Suspense>`. Calling the catalogue in `generateStaticParams` doesn't work either, because there is no request at build time. New database-only slugs still render on demand.
- Read the item inside `<Suspense>`, then:
  - `not_found` → `notFound()`
  - `unavailable` → the unavailable state, **not** a 404
- **HTTP 404 for missing and unpublished records: use the proxy check** (`features/catalogue/routeCheck.ts`).
  - **Why the page alone can't do it.** With Cache Components, the static shell starts a 200 response before any request-time code runs. `notFound()` inside the page then renders the not-found UI with `noindex`, but the status stays **200**. Next 16's documentation says to return a request-time 404 from Proxy (`node_modules/next/dist/docs/01-app/02-guides/streaming.md`, "The HTTP contract").
  - **How.** `checkCatalogueRoute(pathname)` does one indexed, published-only lookup with no retries and a 1.5 s timeout. It answers:
    - `"published"`: render the page;
    - `"missing"`: answer 404;
    - `"unknown"`: the database could not answer, so render the page, which shows its unavailable state. An outage is **never** turned into a 404;
    - `null`: not a catalogue detail path.
  - **Wiring (Binaya, in the same PR as your page switch, because `proxy.ts` is shared).** Add `"/resources/:slug"` and `"/services/:slug"` to the matcher, then put this at the top of `proxy()`:

    ```ts
    const catalogue = await checkCatalogueRoute(request.nextUrl.pathname);
    if (catalogue === "missing") return NextResponse.rewrite(new URL("/__catalogue-not-found", request.url), { status: 404 });
    if (catalogue !== null) return NextResponse.next();   // catalogue pages need no session refresh
    ```

    It must land together with the page switch to `getPublished*`. Until then, the pages render static content, and a database-driven 404 would disagree with what they show.
  - **Verified on 28 December 2026** in a disposable combined build: `next start` against real PostgREST 16.8 and PostgreSQL 17.12.
    - A published slug returned 200 with its `<h1>`.
    - Unknown, unpublished, uppercase, encoded-slash and malformed slugs returned **404** with the site's not-found page and `noindex`.
    - Republishing returned 200 on the next request.
    - With the database hanging, the page rendered after about 1.5 s with status 200. With the database down, it rendered immediately.
    - `/resources`, `/` and `/login` were unaffected, and the security headers were present on the 404s.
  - **What stays the same in your page.** Still call `notFound()` on `not_found`. It covers a record unpublished between the proxy check and the render (200 + `noindex` for that one race) and any request that bypasses the matcher.
- `generateMetadata` must not reveal unpublished titles. Use `getPublished*` and fall back to a generic title when the result is not `ok`.

**Booking service options:**
- Build the options from `listPublishedServices()`: `slug` as the value, `name` as the label.
- `unavailable` → disable the form with the unavailable message. Never use the static array.

**Saved resources** (contract §9; the writes are yours):
- **Save:** your Server Action calls `resolvePublishedResourceId(slug)` at the time of the write, then inserts `{ resource_id }`. `not_found` → "This resource is not available".
- **Remove:** delete by the saved row's own `id`. Never look the resource up by slug for removal: an unpublished resource no longer resolves, but the user must still be able to remove it.
- **List:** a row whose embedded resource is `null` (unpublished) shows "This resource is no longer available" with a Remove button, and no title or link.

**Waiting on approval:** D1 (hybrid editing), D2 (ordering), D9 (free downloads, US11/US12). Don't build these yet.

## 3. For Prokash: submissions and admin adapters

**Resolving ids:**
- `resolvePublishedServiceId(slug)` returns the UUID only for a currently published service.
- Resolve inside the Server Action, immediately before the insert, and never cache the result.
- The database re-checks publication on insert (trigger, contract M:397, SQLSTATE `22023`), so a service unpublished in between is still rejected.

**Consultation insert** (contract §7, grant M:526):

| | Columns |
|---|---|
| Send | `service_id`, `first_name`, `last_name`, `email`, `phone` (empty → NULL), `preferred_date` (`YYYY-MM-DD`), `message` (empty → NULL) |
| Never send | `id`, `user_id`, `status`, `created_at` |
| Database sets | `user_id` (session or NULL), `status = 'pending'`, `created_at` |

**Resource enquiry** (contract §8):
- Signed-in users only (`requireUser()`).
- Insert `{ source: "resource", resource_slug }`, and nothing else, with the user's cookie client. The database derives the resource id and title, the name and email, the subject and message, `user_id`, `status = 'new'` and `created_at`.
- You do **not** need `resolvePublishedResourceId` for this.

**Contact enquiry** (contract §6): `source`, `first_name`, `last_name`, `email`, `subject`, `message`.

**For all three inserts:**
- **No `.select()`.** anon has no SELECT on these tables, so asking for rows back fails.
- **Error mapping:** `22023` → "not available"; `42501` → not permitted (treat as signed out); `23514` → invalid input (log the code; generic message); anything else → `error`.
- **Logging:** log the code only, never the message or the row.

**Status values** (database CHECK constraints, unchanged):
- enquiries: `new`, `in_progress`, `resolved`
- consultations: `pending`, `confirmed`, `completed`, `cancelled`

**Admin status updates:**
- Validate the id (UUID) and the status (enum) first.
- Update `status` only.
- Use `.select("id")` so that 0 rows maps to `not_found`.

**Access control:** the database's RLS is the boundary. Always call `requireUser()` / `requireAdmin()` in the action as well.

**Waiting on approval:**
- D3 (US8 service interest on the Contact form, `enquiries.service_id`): a separate migration.
- D11 (US16 email notification).
- D12 (US17 acquisition source).

## 4. For Shahim: labels and states

- **Publication terminology:** the database has only `is_published` (true or false). Use "Published" / "Unpublished" (or "Hidden"). "Archived" is not a state.
- **Status labels:** these are display labels, not stored values.

  | Stored value | Label |
  |---|---|
  | `new` | New |
  | `in_progress` | In Progress |
  | `resolved` | Resolved |
  | `pending` | Pending |
  | `confirmed` | Confirmed |
  | `completed` | Completed |
  | `cancelled` | Cancelled |

  US15 says "New, Contacted, Closed", so the wording for `in_progress` and `resolved` is open (D7). Keep the labels in one mapping so they can change without touching data.
- **Public catalogue states:** loading (Suspense fallback), empty (`ok` with `[]`), unavailable (`unavailable`, any reason, one message), not found (404 page). Don't show different messages for different `reason` values.

## 5. For Regan: verification

**Files:**
- `features/catalogue/{types,mapping,order,public,routeCheck}.ts`
- `tests/unit/catalogue/mapping.test.ts`: validation, mapping, sections, ordering.
- `tests/unit/catalogue/public.test.ts`: the six functions through the **real supabase-js query builder**, with a fake PostgREST in place of `fetch`. The fake applies the `eq` filters it receives, so a missing `is_published` filter leaks the unpublished fixtures and fails the tests. `next/headers` throws, so any cookie access fails.

- `tests/unit/catalogue/routeCheck.test.ts`: the proxy 404 check (paths, minimal query, no cookies, no retries, timeout, never 404 on failure).

**Run:** `npx vitest run tests/unit/catalogue`.

**Mutation checks done:** each of these deliberate breaks was caught by the tests.
- removing the `is_published` filter (in the reads and in the route check);
- skipping invalid rows instead of failing;
- using the cookie client;
- re-enabling retries in the route check;
- turning a route-check failure or missing configuration into a 404.

**Local integration (not repeatable from the repository alone).** Real supabase-js, then real PostgREST 16.8, then PostgreSQL 17.12:
- **Database:** `develop` migrations, then PR #37's migration and seed, with the repository's RLS (anon role, JWT signed locally).
- **Two starting states:** a fresh database, and one in hosted dev's current state.
- **Result:** 13/13 in each, plus `rls_policies.test.sql` 127/127 and `reconcile_resources.test.sql` 34/34 (21 December 2026).
- **Repeated on 28 December 2026** on a combined checkout: `develop` `c93a6de` plus PR #37, this branch and the security branch. Results: 12/12 integration tests in both starting states, 127/127 and 34/34, a second seed run inserting nothing, and an unchanged privilege snapshot (all nine sections).

A local Next production build with temporary probe pages (not committed) confirmed:
- builds succeed with and without the Supabase env, with **0** database requests during the build;
- publication changes, invalid data and an outage show on the next request.

**Acceptance criteria** (contract §14, catalogue items 6–10):

| Item | Status |
|---|---|
| 6. Public lists are published-only, also for an admin session | Met by construction: no session is used, and the filter is explicit |
| 7. The six services keep their copy, order and detail; a database-only service renders without rich blocks | Met at the data layer. Rendering is Utsab's |
| 8. Missing and unpublished slugs give identical results; failure shows the unavailable state | Met at the data layer. A true HTTP 404 needs the proxy wiring in §2, verified in a local combined build. Without it, the status is 200 + `noindex` |
| 9. Invalid data gives `unavailable` / `invalid_data`, never a shorter list | Met |
| 10. Deterministic order | Met |

**Known limitations:**
- No persistent caching (§6).
- Hosted PostgREST and Supabase gateway behaviour is not exercised.
- PostgREST 16.8 locally; the hosted version may differ.
- Pages are not wired yet (Utsab).
- True 404s depend on the proxy wiring landing with the page switch (§2).
- Hosted dev has **0 published services** (Prokash's 25 December report, PR #44). `listPublishedServices()` will return an empty list there until PR #37's seed is applied with approval.

**Integration order:**
1. PR #37: migration, contract.
2. This branch.
3. Utsab's UI wiring and Prokash's adapters, in parallel.
4. W6-B1 admin catalogue management.

## 6. Caching: deferred on purpose

**Why reads are uncached:**
- They are correct and simple.
- Publication changes show immediately.
- Errors are never cached.
- UUID lookups for writes can never be stale.

**A cached layer was not added,** because none of the following could be verified locally:
- invalidation on publish or unpublish, which needs the W6-B1 admin mutations;
- `cacheLife` behaviour on Vercel.

**Recommended later (W6-B1),** for the four `list*` / `get*` reads only, never the `resolve*` functions:
1. An inner `"use cache"` function with `cacheTag("catalogue:services" | "catalogue:resources")` and a short `cacheLife`.
2. That inner function throws on any failure, so failures are never cached. The outer wrapper converts the throw into `unavailable`.
3. It must not call `connection()`: that throws inside `"use cache"`. It must not read the cookie client.
4. Every admin catalogue mutation calls `updateTag(...)`.

**Verify before enabling:**
- publish, unpublish and featured changes appear immediately after `updateTag`;
- a cached error never appears;
- CI builds without the Supabase env still pass.
