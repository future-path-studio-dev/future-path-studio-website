# Future Path Studio — RLS Policy Proposal (Updated 4 December 2026)

## Purpose

This document describes the row-level security (RLS), grants, triggers and frontend submission contract implemented by `20261204_initial_schema_REVIEW_FIXES.sql`. Apply the migration only to a clean **development** database after team review. Do not apply it to production.

## Tables covered

RLS is enabled on all six public tables:

- `profiles`
- `services`
- `resources`
- `enquiries`
- `consultation_requests`
- `saved_resources`

## Access policy summary

| Table | Anonymous visitor | Authenticated client | Admin |
|---|---|---|---|
| `profiles` | No access | Read/update own permitted profile fields | Read all profiles |
| `services` | Read published rows only | Read published rows only | Read all; insert, update and delete |
| `resources` | Read published rows only | Read published rows only | Read all; insert, update and delete |
| `enquiries` | Insert contact-page enquiry only; no read | Insert contact-page or own resource enquiry; read own rows | Read all and update status |
| `consultation_requests` | Insert request only; no read | Insert request; read own rows | Read all and update status |
| `saved_resources` | No access | Select/insert/delete own rows only | No separate admin access is granted by this policy |

### Public SELECT policy separation

`services` and `resources` use separate SELECT policies:

- Role `anon`: `is_published = TRUE` only. The anonymous policy does not call `is_admin()`.
- Role `authenticated`: published rows, or all rows when `public.is_admin()` returns true.

The `is_admin()` function is `SECURITY DEFINER`, uses an empty `search_path`, and is executable by `authenticated` only. This avoids requiring anonymous users to execute an admin-check function.

## Profile creation and role protection

- An `AFTER INSERT` trigger on `auth.users` creates a matching `profiles` row.
- The trigger always assigns `role = 'client'`; it does not trust role metadata supplied during signup.
- Authenticated users can update only `first_name`, `last_name` and `organisation` through the granted column permissions.
- Clients cannot update `role` or `email` through the public client grant. Admin promotion must use a trusted server/service-role process and must never be exposed to client-side code.

## Enquiry and consultation submission rules

### Contact-page enquiries

- Anonymous and authenticated visitors may insert a contact enquiry.
- Required fields: `first_name` (1–100), `last_name` (1–100), `email` (1–254), `subject` (1–150), `message` (1–5000).
- Frontend source value `contact-page` is normalised by a `BEFORE INSERT` trigger to database value `contact_page`.
- Contact-page enquiries cannot include `resource_id` or `resource_slug`.
- Initial status is always forced to `new`, regardless of a client-supplied value.

### Resource enquiries

- A user must be authenticated.
- The backend resolves the submitted resource slug to a published `resources.id` before inserting.
- Required insert payload: `source: 'resource'`, `resource_id`, and a non-empty `message` (1–5000 characters). `subject` is optional; if omitted, the database derives `Resource enquiry: <resource title>`.
- The database trigger derives `user_id`, first name, last name and email from the verified Supabase Auth session/profile. Do not trust client-supplied identity fields.
- The trigger stores the canonical resource slug and rejects unpublished or missing resources.
- Initial status is always forced to `new`.

### Consultation requests

- Anonymous and authenticated visitors may submit a consultation request.
- If `user_id` is supplied, it must match the authenticated session; anonymous submissions leave it null.
- Initial status is always forced to `pending`, regardless of a client-supplied value.
- Only admins may update request status.

## Resource deletion and enquiry history

`enquiries.resource_id` uses `ON DELETE RESTRICT`, not `ON DELETE SET NULL`. This is intentional because a resource enquiry must retain a valid resource relationship. A resource linked to enquiries cannot be physically deleted. Admins should unpublish/archive it instead. This preserves historical enquiry integrity and satisfies the source/resource CHECK constraint.

## Grants and least privilege

Table privileges are revoked from `anon` and `authenticated` before narrowly scoped grants are applied. RLS policies then restrict rows. In particular:

- clients receive no update grant on `profiles.role` or `profiles.email`;
- clients receive no general update grant on enquiries or consultation requests;
- the `status` update column grant is paired with admin-only UPDATE RLS policies;
- saved-resource operations are limited by RLS to the current user.

## Required development verification before approval

The SQL file is a proposed migration and has **not yet been executed**. Before asking for approval, test on a clean development database only:

1. Apply the migration to a clean `future-path-studio-dev` database and confirm it completes without SQL errors.
2. As `anon`, confirm only published services/resources are visible; confirm unpublished rows and private tables are not visible.
3. As `anon`, insert a contact-page enquiry using `source = 'contact-page'`; confirm it is stored as `contact_page` with status `new`.
4. As `anon`, attempt a resource enquiry and confirm it is rejected.
5. Create two separate client accounts (A and B). Confirm A cannot read B's profile, enquiries, consultation requests or saved resources, and vice versa.
6. As a client, attempt to change `profiles.role` to `admin`; confirm the update is denied.
7. Register a new Auth user; confirm the profile trigger creates a profile with role `client`, even if signup metadata contains a role value of `admin`.
8. As a client, submit a resource enquiry with a valid published `resource_id` and non-empty message; confirm identity fields and `user_id` are derived from the session and status is `new`.
9. Attempt to submit `resolved`, `confirmed` or `completed` as an initial status; confirm triggers overwrite enquiry status to `new` and consultation status to `pending`.
10. Attempt to delete a resource referenced by an enquiry; confirm deletion is blocked. Confirm unpublishing the resource remains possible for an admin.
11. As an admin, confirm access to unpublished content and ability to manage services/resources and update enquiry/consultation statuses.

Record actual outcomes, errors and screenshots in the PR. Do not describe these checks as passed until they have been run.

## Environment separation

- Development: `future-path-studio-dev` — permitted target for clean migration and RLS testing.
- Production: `future-path-studio` — do not run this migration or test SQL against it.
- Never commit `.env` files, service-role keys or database passwords.
