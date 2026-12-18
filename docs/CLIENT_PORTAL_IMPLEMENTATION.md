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

## Data (backend boundary)

All pages read one object from `getClientPortalData()` in `features/client/portalData.ts`. Both every `/client/*` page component (inside `<Suspense>`) and `getClientPortalData()` call `requireUser()` before any data—including local sample data—is returned.

- **Local development (`npm run dev`):** returns sample data only after `requireUser()` succeeds, so the pages can be built, reviewed and screenshotted without exposing guest data.
- **Everywhere else, until connected:** returns empty lists (`source: "unavailable"`) after `requireUser()` succeeds. Each page then shows its empty state. No sample data reaches production.
- **To connect it (W5-U2):**
  1. Keep `const user = await requireUser();`.
  2. Query `enquiries`, `consultation_requests`, `saved_resources` (joined to `resources`) and `profiles` through the user's own session, filtered by `user.id` so that RLS and explicit ownership filters apply.
  3. Map the rows to `features/client/types.ts` and return `source: "live"`.

  Nothing in the pages needs to change.

**Profile form:** `features/client/updateProfile.ts` calls `requireUser()` before reading or validating `FormData`, validates the fields, and currently returns `unavailable`. When wired (W5-U3), it should update `profiles` for the verified `user.id` only and must never change `role` or `email`. Email is read-only in the UI.

## Portal layout and wiring (after PR #21)

- `app/client/layout.tsx` now uses `components/client/ClientPortalHeader.tsx` (slim dark app bar with the logo, a "Client Portal" label and "Back to website") instead of the public Navbar and Footer, so the portal looks like an account area rather than the marketing site.
- The page background is `bg-alternate`; the sidebar and the page content sit on white cards.
- `app/client/page.tsx` renders the dashboard (`ClientDashboard`) behind `requireUser()`, shows the signed-in email, and keeps the Log out button in the page header (`actions` prop of `ClientPortalShell`).
- Login protection (`proxy.ts`, `requireUser()`) is unchanged.
