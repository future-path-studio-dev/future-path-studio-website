# Client portal frontend implementation notes

Week 5 work by Utsab on `feature/w5-utsab-client-portal`, based on `develop`. This is the frontend only. Loading and saving the signed-in user's data is Binaya's Week 5 backend task.

## Pages and components

| Task | Route | Files |
| --- | --- | --- |
| Client dashboard layout | all `/client` pages | `components/client/ClientPortalShell.tsx`, `components/client/ClientPortalNav.tsx` |
| Dashboard overview | `/client` | `components/client/ClientDashboard.tsx` (see "Wiring" below) |
| My Enquiries | `/client/enquiries` | `app/client/enquiries/page.tsx`, `components/client/EnquiriesList.tsx` |
| My Consultations | `/client/consultations` | `app/client/consultations/page.tsx`, `components/client/ConsultationsList.tsx` |
| Saved Resources | `/client/saved-resources` | `app/client/saved-resources/page.tsx`, `components/client/SavedResourcesList.tsx` |
| Profile and Settings | `/client/profile` | `app/client/profile/page.tsx`, `components/client/ProfileForm.tsx` |

Shared pieces:
- `components/client/PortalUi.tsx`: status chip, card, empty state
- `features/client/format.ts`: date and status labels
- `features/client/types.ts`: data shapes, matching the PR #17 tables

## Layout

- **Desktop (900 px and wider):** sticky sidebar navigation beside the content.
- **Mobile:** the navigation becomes a two-column grid of buttons above the content, so nothing scrolls sideways. The current page is marked with `aria-current="page"`.
- **Loading:** each page renders its data inside `<Suspense>`, with a skeleton fallback. When the data comes from the session, it streams in at request time.
- **Empty states:** every list has one, with a link to the next step (Contact, Book a consultation, Browse resources).
- **Status chips:**
  - Enquiries: New, In progress, Resolved. These match the `enquiries.status` values.
  - Consultations: Pending, Confirmed, Completed, Cancelled. These match the `consultation_requests.status` values. Consultations are split into Upcoming (pending or confirmed) and Past.

## Data (W5-U2, live queries)

All pages read one object from `getClientPortalData()` in `features/client/portalData.ts`. Every `/client/*` page component (inside `<Suspense>`) and `getClientPortalData()` call `requireUser()` before any data is returned.

- **Live reads:** after `requireUser()`, `getClientPortalData()` uses the signed-in user's own cookie client (`createSupabaseServerClient()`) and queries `profiles` by `id` and `enquiries` / `consultation_requests` / `saved_resources` (joined to `resources`) by `user_id`, with explicit ownership filters in addition to RLS. Only the columns listed in `docs/DATA_CONTRACT.md` section 9 are selected.
- **Per-section results:** each section is `{ status: "ok", data }` or `{ status: "unavailable" }` (`PortalResult<T>` in `features/client/types.ts`). Empty is a successful `ok` result; a failed query is `unavailable` and the page shows an unavailable message, never an empty state.
- **Invalid data:** unknown enum values or malformed rows make that section `unavailable` (`invalid_data` is logged). Errors are logged as a code only, not messages, emails or row contents.
- **Unpublished saved item:** RLS returns the saved row with a null embedded resource, so the list shows a neutral "This resource is no longer available" entry with no title, slug, category or link.
- **Demo data:** sample fixtures are only returned when `NODE_ENV=development` **and** `PORTAL_DEMO_MODE=true`; the portal shows a visible "Demo data" notice. Preview and production builds always query live rows.

## Profile saving and saved resources (W5-U3)

- **Profile form:** `features/client/updateProfile.ts` calls `requireUser()` before reading or validating `FormData`. It updates only the caller's own `profiles` row through their cookie client, sending `first_name`, `last_name` and `organisation` only (empty organisation → `NULL`). `email`, `role` and `id` are never sent and the email field stays read-only. It treats zero updated rows as an error, reports `saved` only after the database acknowledges a row, logs error codes only, and calls `revalidatePath("/client/profile")` only on success.
- **Save action:** `features/client/savedResources.ts` resolves a published resource from the slug (until Binaya's shared catalogue resolver in `features/catalogue/public.ts` lands, it queries `resources` with the same published-only rule) and inserts only `{ resource_id }`; `user_id` defaults to `auth.uid()`. A duplicate save (`23505`) returns `already_saved`, a missing/unpublished resource returns `not_found`, and `42501` is treated as signed out. Guests get a login prompt and no write.
- **Remove action:** `removeSavedResource(id)` deletes by saved-row id only (never by slug) and reports `removed` only when a row was deleted; another user's id matches no row and returns `not_found`. Unpublished saved items can still be removed.
- **UI:** `components/resources/SaveResourceButton.tsx` is wired on the public resource detail page with pending, success, login prompt and error states. `components/client/RemoveSavedResourceButton.tsx`, used in `SavedResourcesList`, shows pending and error states and refreshes the list only after a confirmed delete.
- **Tests:** `tests/unit/client/clientPortalData.test.ts` covers live reads, ownership filters and per-section unavailable states; `tests/unit/client/clientMutations.test.ts` covers profile updates, save/remove, forged fields, idempotency and zero-row handling.

## Portal layout and wiring (after PR #21)

- `app/client/layout.tsx` now uses `components/client/ClientPortalHeader.tsx` (slim dark app bar with the logo, a "Client Portal" label and "Back to website") instead of the public Navbar and Footer, so the portal looks like an account area rather than the marketing site.
- The page background is `bg-alternate`; the sidebar and the page content sit on white cards.
- `app/client/page.tsx` renders the dashboard (`ClientDashboard`) behind `requireUser()`, shows the signed-in email, and keeps the Log out button in the page header (`actions` prop of `ClientPortalShell`).
- Login protection (`proxy.ts`, `requireUser()`) is unchanged.
