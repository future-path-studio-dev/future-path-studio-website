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
- **Mobile:** the navigation becomes a row of horizontally scrolling tabs above the content. The current page is marked with `aria-current="page"`.
- **Loading:** each page renders its data inside `<Suspense>`, with a skeleton fallback. When the data comes from the session, it streams in at request time.
- **Empty states:** every list has one, with a link to the next step (Contact, Book a consultation, Browse resources).
- **Status chips:**
  - Enquiries: New, In progress, Resolved. These match the `enquiries.status` values.
  - Consultations: Pending, Confirmed, Completed, Cancelled. These match the `consultation_requests.status` values. Consultations are split into Upcoming (pending or confirmed) and Past.

## Data (backend boundary)

All pages read one object from `getClientPortalData()` in `features/client/portalData.ts`.

- **Local development (`npm run dev`):** returns sample data, so the pages can be built, reviewed and screenshotted.
- **Everywhere else, until connected:** returns empty lists. Each page then shows its empty state. No sample data reaches production.
- **To connect it (Binaya):**
  1. Call `requireUser()`.
  2. Query `enquiries`, `consultation_requests`, `saved_resources` (joined to `resources`) and `profiles` through the user's own session, so that RLS applies.
  3. Map the rows to `features/client/types.ts` and return `source: "live"`.

  Nothing in the pages needs to change.

**Profile form:** `features/client/updateProfile.ts` validates the fields and currently returns `unavailable`. The backend should update `profiles` for `requireUser().id` only. It must never change `role` or `email`. Email is read-only in the UI.

## Wiring with PR #21 (auth)

PR #21 owns `app/client/layout.tsx` (the site Navbar and Footer), `app/client/page.tsx`, and the login protection (`proxy.ts`, `requireUser()`). To avoid merge conflicts, this branch does not touch those files.

Until PR #21 is merged:
- the new `/client/*` pages show without the site header and footer
- `/client` itself shows a 404

After it is merged, replace the placeholder body of `app/client/page.tsx` with:

```tsx
<ClientPortalShell title="Dashboard" description="An overview of your account.">
  <Suspense fallback={<ClientPortalLoading />}>
    <Dashboard />
  </Suspense>
</ClientPortalShell>

async function Dashboard() {
  await requireUser();
  const data = await getClientPortalData();
  return <ClientDashboard data={data} />;
}
```

Keep the Sign out button, for example in the dashboard header.
