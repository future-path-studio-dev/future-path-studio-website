-- DEVELOPMENT ONLY. Removes everything 20261127000000_initial_schema.sql
-- creates. It deletes all profiles, services, resources, enquiries,
-- consultation requests and saved resources. Auth users are NOT deleted.
--
-- Never run this on production. Export any dev data you want to keep first.
--
-- The two auth.users triggers can only be dropped by the owner of auth.users.
-- If the first statements fail with "must be owner of relation users", see
-- "Rollback" in docs/rls-policy-proposal.md.

BEGIN;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP TRIGGER IF EXISTS on_auth_user_email_changed ON auth.users;

DROP TABLE IF EXISTS
    public.saved_resources,
    public.consultation_requests,
    public.enquiries,
    public.resources,
    public.services,
    public.profiles;

DROP FUNCTION IF EXISTS
    public.set_updated_at(),
    public.protect_profile_columns(),
    public.handle_new_auth_user(),
    public.handle_auth_user_email_change(),
    public.prepare_resource_enquiry(),
    public.prepare_consultation_request(),
    public.set_initial_request_status(),
    public.is_admin();

COMMIT;
