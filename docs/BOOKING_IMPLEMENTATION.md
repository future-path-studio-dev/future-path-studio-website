# Consultation booking implementation notes

Week 4 work by Utsab on `feature/w4-utsab-booking`, based on `develop`. The booking frontend follows the Contact form patterns (`docs/CONTACT_IMPLEMENTATION.md`), so both forms validate, submit and report errors in the same way.

## Files

| Part | File |
| --- | --- |
| Page and hero | `app/(public)/book-consultation/page.tsx` |
| Page body (cards or confirmation) | `components/booking/BookingMain.tsx` |
| Form | `components/booking/BookingForm.tsx` |
| Confirmation state | `components/booking/BookingSuccess.tsx` |
| Information card | `components/booking/WhatToExpect.tsx` |
| Validation rules (browser and server) | `features/consultations/validation.ts` |
| Server Action | `features/consultations/submitConsultation.ts` |
| Backend integration boundary | `features/consultations/store.ts` |
| Unit tests | `tests/unit/consultations/validation.test.ts` |
| Browser tests | `tests/e2e/booking.spec.ts` |

The "Request a Consultation" button on each service detail page now opens `/book-consultation?service=<slug>`, with that service preselected. An unknown slug is ignored.

## Fields

The fields match `public.consultation_requests` in Prokash's migration.

| Field | Required | Rules |
| --- | --- | --- |
| Service | Yes | Must be one of the six services in `features/services/services.ts` |
| First name, last name | Yes | 1–100 characters, whitespace-only rejected |
| Email | Yes | ≤ 254 characters, basic `name@domain.tld` shape |
| Phone | No | ≤ 40 characters, 8–15 digits, may use spaces, brackets, dashes and a leading `+` |
| Preferred date | Yes | From tomorrow, within 6 months, Monday to Friday (Sydney time) |
| Message | No | ≤ 5000 characters |

## States

- **Default:** service select, two-column name, email and phone rows on desktop, single column on mobile (below 600 px).
- **Validation errors:** these appear after the first submit and then update as the user types. Invalid fields get a red border, `aria-invalid` and `aria-describedby`, and focus moves to the first invalid field. A screen-reader status announces how many fields need fixing.
- **Loading:** the button is disabled, shows a spinner and reads "Submitting…", and the form gets `aria-busy`. The spinner stops when the user has reduced motion turned on.
- **Not available (current state):** `getConsultationStore()` returns `null`, so the form says the request has not been sent and gives the email address. The entered values are kept.
- **Error:** if saving throws, the form shows a "has not been sent" message with a retry suggestion.
- **Confirmation:** only after a real save. It shows the service, the preferred date and the reply email, and makes clear that the request is not yet a confirmed booking.

## Making real submissions work (Week 5, backend)

Implement `ConsultationStore.save()` in `features/consultations/store.ts` as an insert into `public.consultation_requests`:

- resolve `serviceSlug` to `services.id` on the server
- set `user_id` from the verified session when the user is signed in, never from form input
- store an empty `phone` or `message` as `NULL`

Nothing in the page or the form needs to change.

## Assumptions to confirm with the client

- Weekdays only, from tomorrow, up to 6 months ahead.
- Only a preferred date is collected, not a time. The table has no time column.
- `hello@futurepathstudio.com` as the fallback address (same as Contact).
