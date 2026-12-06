-- The Future Path Studio
-- Initial database migration (PR #17), with the security and compatibility
-- corrections described in docs/rls-policy-proposal.md.
--
-- IMPORTANT:
-- 1. Apply ONLY to a clean future-path-studio-dev database, after review.
-- 2. NEVER run this against the production project.
-- 3. Tested on PostgreSQL 17 with supabase/verification/rls_policies.test.sql
--    (see the doc for the commands and results). Repeat that test on the dev
--    project's database before relying on it.
--
-- Who may do what is decided in three layers, all in this file:
--   * grants: which tables and COLUMNS each role may touch at all;
--   * triggers: values a client must never choose (owner, status, timestamps,
--     identity on resource enquiries) are set by the database;
--   * RLS policies: which ROWS each user may see or change.
--
-- Frontend contracts (see the doc for the full mapping):
--   * Contact form (features/enquiries): first_name, last_name, email,
--     subject, message, source = 'contact-page'. Stored as 'contact_page'.
--   * Resource enquiry dialog (features/resources): sends only the resource
--     slug, from a signed-in user. Identity, subject and message are filled in
--     by the database.
--
-- "Client roles" below means anon and authenticated: the roles PostgREST uses
-- for requests made with the publishable key. service_role and the SQL editor
-- are trusted and are not restricted by the triggers (RLS does not apply to
-- them either).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    -- A name is optional, but when present it may not be blank.
    first_name TEXT CHECK (first_name IS NULL OR char_length(btrim(first_name)) BETWEEN 1 AND 100),
    last_name TEXT CHECK (last_name IS NULL OR char_length(btrim(last_name)) BETWEEN 1 AND 100),
    -- Copy of auth.users.email, kept in sync by triggers (section 4). Not
    -- UNIQUE: Auth owns uniqueness, and a stale copy must never block a new
    -- registration.
    email TEXT CHECK (email IS NULL OR char_length(btrim(email)) <= 254),
    organisation TEXT CHECK (organisation IS NULL OR char_length(btrim(organisation)) <= 200),
    -- Client roles can never set or change this column (grants + trigger).
    -- Admins are assigned with trusted SQL only (see the doc).
    role TEXT NOT NULL DEFAULT 'client' CHECK (role IN ('client', 'admin')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 150),
    slug TEXT NOT NULL UNIQUE CHECK (char_length(btrim(slug)) BETWEEN 1 AND 160),
    description TEXT,
    category TEXT CHECK (category IS NULL OR char_length(category) <= 100),
    is_published BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.resources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
    slug TEXT NOT NULL UNIQUE CHECK (char_length(btrim(slug)) BETWEEN 1 AND 200),
    description TEXT,
    category TEXT NOT NULL CHECK (char_length(btrim(category)) BETWEEN 1 AND 100),
    resource_type TEXT CHECK (resource_type IS NULL OR char_length(resource_type) <= 100),
    is_published BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.enquiries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Set by the database from the session (section 5), never by the client.
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    -- SET NULL so a resource can be deleted without losing enquiry history:
    -- resource_slug and resource_title keep a copy of what was enquired about.
    resource_id UUID REFERENCES public.resources(id) ON DELETE SET NULL,
    resource_slug TEXT CHECK (resource_slug IS NULL OR char_length(btrim(resource_slug)) BETWEEN 1 AND 200),
    resource_title TEXT CHECK (resource_title IS NULL OR char_length(btrim(resource_title)) BETWEEN 1 AND 200),
    source TEXT NOT NULL DEFAULT 'contact_page'
        CHECK (source IN ('contact_page', 'resource')),
    first_name TEXT NOT NULL
        CHECK (char_length(btrim(first_name)) BETWEEN 1 AND 100),
    last_name TEXT NOT NULL
        CHECK (char_length(btrim(last_name)) BETWEEN 1 AND 100),
    -- Same rule as the contact form: one "@", a dot in the domain, no spaces.
    email TEXT NOT NULL
        CHECK (char_length(btrim(email)) BETWEEN 1 AND 254
               AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
    subject TEXT NOT NULL
        CHECK (char_length(btrim(subject)) BETWEEN 1 AND 150),
    message TEXT NOT NULL
        CHECK (char_length(btrim(message)) BETWEEN 1 AND 5000),
    status TEXT NOT NULL DEFAULT 'new'
        CHECK (status IN ('new', 'in_progress', 'resolved')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- A resource enquiry always keeps the slug and title. resource_id is
    -- required when it is submitted (policy + trigger) and becomes NULL only
    -- if the resource is later deleted.
    CONSTRAINT enquiries_source_resource_check CHECK (
        (source = 'contact_page' AND resource_id IS NULL AND resource_slug IS NULL AND resource_title IS NULL)
        OR
        (source = 'resource' AND resource_slug IS NOT NULL AND resource_title IS NOT NULL)
    )
);

CREATE TABLE IF NOT EXISTS public.consultation_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Set by the database from the session (section 6), never by the client.
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    service_id UUID REFERENCES public.services(id) ON DELETE SET NULL,
    first_name TEXT NOT NULL CHECK (char_length(btrim(first_name)) BETWEEN 1 AND 100),
    last_name TEXT NOT NULL CHECK (char_length(btrim(last_name)) BETWEEN 1 AND 100),
    email TEXT NOT NULL
        CHECK (char_length(btrim(email)) BETWEEN 1 AND 254
               AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
    phone TEXT CHECK (phone IS NULL OR char_length(phone) <= 40),
    preferred_date DATE,
    message TEXT CHECK (message IS NULL OR char_length(message) <= 5000),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'confirmed', 'completed', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.saved_resources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Defaults to the signed-in user, so the client only sends resource_id.
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    resource_id UUID NOT NULL REFERENCES public.resources(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT saved_resources_user_resource_unique UNIQUE (user_id, resource_id)
);

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- The UNIQUE(user_id, resource_id) constraint already creates an index whose
-- leading column is user_id, so a separate user_id index is unnecessary.
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_enquiries_user_id
    ON public.enquiries(user_id);

CREATE INDEX IF NOT EXISTS idx_enquiries_resource_id
    ON public.enquiries(resource_id);

CREATE INDEX IF NOT EXISTS idx_consultation_requests_user_id
    ON public.consultation_requests(user_id);

CREATE INDEX IF NOT EXISTS idx_consultation_requests_service_id
    ON public.consultation_requests(service_id);

CREATE INDEX IF NOT EXISTS idx_saved_resources_resource_id
    ON public.saved_resources(resource_id);

-- ---------------------------------------------------------------------------
-- 3. Profile maintenance: updated_at and protected columns
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at = pg_catalog.now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_set_updated_at ON public.profiles;
CREATE TRIGGER profiles_set_updated_at
BEFORE UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

-- Second line of defence behind the column grants in section 9: even if a
-- broader UPDATE grant is added by mistake later, client roles still cannot
-- change who a profile belongs to, its email copy or its role.
-- SECURITY INVOKER on purpose: current_user is then the role making the change.
CREATE OR REPLACE FUNCTION public.protect_profile_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('anon', 'authenticated')
       AND (NEW.id IS DISTINCT FROM OLD.id
            OR NEW.role IS DISTINCT FROM OLD.role
            OR NEW.email IS DISTINCT FROM OLD.email) THEN
        RAISE EXCEPTION 'This profile field cannot be changed here'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_protect_columns ON public.profiles;
CREATE TRIGGER profiles_protect_columns
BEFORE UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.protect_profile_columns();

-- ---------------------------------------------------------------------------
-- 4. Safe profile creation after Supabase Auth registration
-- raw_user_meta_data is supplied by whoever calls signUp, so it is treated as
-- untrusted text: only string values are used, control characters are removed,
-- names are trimmed and cut to 100 characters. Bad metadata never makes the
-- registration fail. The role is always 'client'.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_first_name TEXT;
    v_last_name TEXT;
BEGIN
    IF pg_catalog.jsonb_typeof(NEW.raw_user_meta_data -> 'first_name') = 'string' THEN
        v_first_name := NULLIF(pg_catalog.btrim(pg_catalog.left(pg_catalog.btrim(
            pg_catalog.regexp_replace(NEW.raw_user_meta_data ->> 'first_name', '[[:cntrl:]]', '', 'g')), 100)), '');
    END IF;

    IF pg_catalog.jsonb_typeof(NEW.raw_user_meta_data -> 'last_name') = 'string' THEN
        v_last_name := NULLIF(pg_catalog.btrim(pg_catalog.left(pg_catalog.btrim(
            pg_catalog.regexp_replace(NEW.raw_user_meta_data ->> 'last_name', '[[:cntrl:]]', '', 'g')), 100)), '');
    END IF;

    INSERT INTO public.profiles (id, first_name, last_name, email, role)
    VALUES (
        NEW.id,
        v_first_name,
        v_last_name,
        CASE WHEN pg_catalog.char_length(NEW.email) <= 254 THEN NEW.email END,
        'client'
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_new_auth_user();

-- Keep profiles.email equal to the confirmed Auth email.
CREATE OR REPLACE FUNCTION public.handle_auth_user_email_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.profiles
    SET email = CASE WHEN pg_catalog.char_length(NEW.email) <= 254 THEN NEW.email END
    WHERE id = NEW.id;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_email_changed ON auth.users;
CREATE TRIGGER on_auth_user_email_changed
AFTER UPDATE OF email ON auth.users
FOR EACH ROW
WHEN (OLD.email IS DISTINCT FROM NEW.email)
EXECUTE FUNCTION public.handle_auth_user_email_change();

-- ---------------------------------------------------------------------------
-- 5. Enquiries: owner, identity and resource details come from the database
--
-- For client roles:
--   * user_id is always the signed-in user (NULL for anonymous visitors), so
--     a client can neither hide nor forge who sent an enquiry;
--   * 'contact-page' (the value the contact form sends) becomes 'contact_page';
--   * a resource enquiry needs a signed-in user and a published resource,
--     given by resource_id or resource_slug (the dialog only knows the slug).
--     Name and email come from the user's profile; any values sent are
--     replaced. Subject and message are filled in when not supplied, because
--     the current dialog has no fields for them.
--
-- SECURITY INVOKER: lookups run with the caller's own RLS, which already lets
-- a signed-in user read their profile and published resources. No elevated
-- privileges are needed.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.prepare_resource_enquiry()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_resource_id UUID;
    v_resource_slug TEXT;
    v_resource_title TEXT;
    v_first_name TEXT;
    v_last_name TEXT;
    v_email TEXT;
BEGIN
    IF NEW.source = 'contact-page' THEN
        NEW.source := 'contact_page';
    END IF;

    -- Trusted roles (service_role, SQL editor) store what they send; the
    -- table constraints still apply.
    IF current_user NOT IN ('anon', 'authenticated') THEN
        RETURN NEW;
    END IF;

    NEW.user_id := auth.uid();

    IF NEW.source = 'resource' THEN
        IF NEW.user_id IS NULL THEN
            RAISE EXCEPTION 'Sign-in is required to submit a resource enquiry'
                USING ERRCODE = '42501';
        END IF;

        IF NEW.resource_id IS NOT NULL OR NEW.resource_slug IS NOT NULL THEN
            SELECT r.id, r.slug, r.title
            INTO v_resource_id, v_resource_slug, v_resource_title
            FROM public.resources AS r
            WHERE r.is_published = TRUE
              AND (NEW.resource_id IS NULL OR r.id = NEW.resource_id)
              AND (NEW.resource_slug IS NULL OR r.slug = NEW.resource_slug);
        END IF;

        -- Same message whether the resource is missing, unpublished, or the
        -- id and slug disagree: nothing is revealed about unpublished content.
        IF v_resource_id IS NULL THEN
            RAISE EXCEPTION 'The selected resource is not available'
                USING ERRCODE = '22023';
        END IF;

        SELECT
            COALESCE(p.first_name, 'Client'),
            COALESCE(p.last_name, 'User'),
            p.email
        INTO v_first_name, v_last_name, v_email
        FROM public.profiles AS p
        WHERE p.id = NEW.user_id;

        IF v_email IS NULL THEN
            RAISE EXCEPTION 'A valid email address is required on the account'
                USING ERRCODE = '22023';
        END IF;

        NEW.resource_id := v_resource_id;
        NEW.resource_slug := v_resource_slug;
        NEW.resource_title := v_resource_title;
        NEW.first_name := v_first_name;
        NEW.last_name := v_last_name;
        NEW.email := v_email;

        IF NEW.subject IS NULL OR pg_catalog.btrim(NEW.subject) = '' THEN
            NEW.subject := pg_catalog.left('Resource enquiry: ' || v_resource_title, 150);
        END IF;

        IF NEW.message IS NULL OR pg_catalog.btrim(NEW.message) = '' THEN
            NEW.message := 'Sent with the "Enquire About This Resource" button. No message was added.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enquiries_prepare_resource ON public.enquiries;
CREATE TRIGGER enquiries_prepare_resource
BEFORE INSERT ON public.enquiries
FOR EACH ROW
EXECUTE FUNCTION public.prepare_resource_enquiry();

-- ---------------------------------------------------------------------------
-- 6. Consultation requests: owner from the session, published services only
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.prepare_consultation_request()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user NOT IN ('anon', 'authenticated') THEN
        RETURN NEW;
    END IF;

    NEW.user_id := auth.uid();

    -- Runs with the caller's RLS, so only published services are found.
    IF NEW.service_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.services AS s
        WHERE s.id = NEW.service_id AND s.is_published = TRUE
    ) THEN
        RAISE EXCEPTION 'The selected service is not available'
            USING ERRCODE = '22023';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS consultations_prepare_request ON public.consultation_requests;
CREATE TRIGGER consultations_prepare_request
BEFORE INSERT ON public.consultation_requests
FOR EACH ROW
EXECUTE FUNCTION public.prepare_consultation_request();

-- ---------------------------------------------------------------------------
-- 7. Safe initial status and timestamp on public submissions
-- Client roles cannot send status or created_at at all (column grants in
-- section 9); this trigger is the second line of defence. Admins change status
-- later through the admin-only UPDATE policy.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_initial_request_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user NOT IN ('anon', 'authenticated') THEN
        RETURN NEW;
    END IF;

    NEW.created_at := pg_catalog.now();
    IF TG_TABLE_NAME = 'enquiries' THEN
        NEW.status := 'new';
    ELSIF TG_TABLE_NAME = 'consultation_requests' THEN
        NEW.status := 'pending';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enquiries_set_initial_status ON public.enquiries;
CREATE TRIGGER enquiries_set_initial_status
BEFORE INSERT ON public.enquiries
FOR EACH ROW
EXECUTE FUNCTION public.set_initial_request_status();

DROP TRIGGER IF EXISTS consultations_set_initial_status ON public.consultation_requests;
CREATE TRIGGER consultations_set_initial_status
BEFORE INSERT ON public.consultation_requests
FOR EACH ROW
EXECUTE FUNCTION public.set_initial_request_status();

-- ---------------------------------------------------------------------------
-- 8. Trusted admin check
-- SECURITY DEFINER avoids recursive RLS evaluation when policies inspect
-- profiles. The function has a fixed empty search_path and schema-qualified
-- object references. It only ever reports on the caller's own account.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
          AND p.role = 'admin'
    );
$$;

-- ---------------------------------------------------------------------------
-- 9. Privileges
--
-- Supabase's default privileges grant ALL on every new table AND EXECUTE on
-- every new function in public to anon and authenticated. "REVOKE ... FROM
-- PUBLIC" does not remove those explicit grants, so both are revoked by name.
-- ---------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consultation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_resources ENABLE ROW LEVEL SECURITY;

-- Functions: only is_admin() is callable by clients (the RLS policies for
-- signed-in users need it). Trigger functions need no EXECUTE grant to fire.
REVOKE ALL ON FUNCTION
    public.set_updated_at(),
    public.protect_profile_columns(),
    public.handle_new_auth_user(),
    public.handle_auth_user_email_change(),
    public.prepare_resource_enquiry(),
    public.prepare_consultation_request(),
    public.set_initial_request_status(),
    public.is_admin()
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

-- Tables: start from nothing, then grant only what the policies below use.
REVOKE ALL ON TABLE
    public.profiles,
    public.services,
    public.resources,
    public.enquiries,
    public.consultation_requests,
    public.saved_resources
FROM anon, authenticated;

GRANT SELECT ON public.services, public.resources TO anon, authenticated;

GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (first_name, last_name, organisation)
    ON public.profiles TO authenticated;

-- Submissions: only the columns a visitor fills in. id, user_id, status,
-- created_at and resource_title can never be supplied by a client.
GRANT INSERT (source, resource_id, resource_slug, first_name, last_name, email, subject, message)
    ON public.enquiries TO anon, authenticated;
GRANT INSERT (service_id, first_name, last_name, email, phone, preferred_date, message)
    ON public.consultation_requests TO anon, authenticated;

GRANT SELECT ON public.enquiries, public.consultation_requests TO authenticated;
-- Paired with admin-only UPDATE policies: only admins can actually use it.
GRANT UPDATE (status) ON public.enquiries, public.consultation_requests TO authenticated;

GRANT SELECT, DELETE ON public.saved_resources TO authenticated;
GRANT INSERT (user_id, resource_id) ON public.saved_resources TO authenticated;

-- Admin content-management permissions; RLS still restricts these to admins.
GRANT INSERT, UPDATE, DELETE ON public.services, public.resources TO authenticated;

-- ---------------------------------------------------------------------------
-- 10. RLS policies
-- ---------------------------------------------------------------------------

-- Profiles: users see/update their own profile; admins can read all profiles.
DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
CREATE POLICY profiles_select_own_or_admin
ON public.profiles FOR SELECT TO authenticated
USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own
ON public.profiles FOR UPDATE TO authenticated
USING (id = (SELECT auth.uid()))
WITH CHECK (id = (SELECT auth.uid()));
-- No client UPDATE grant exists for id, role or email (and see section 3).

-- Services: anonymous visitors see published rows only, through a policy that
-- never calls is_admin(). Signed-in users see published rows; admins see all.
DROP POLICY IF EXISTS services_read_published_or_admin ON public.services;
DROP POLICY IF EXISTS services_public_read_published ON public.services;
DROP POLICY IF EXISTS services_authenticated_read_published_or_admin ON public.services;
CREATE POLICY services_public_read_published
ON public.services FOR SELECT TO anon
USING (is_published = TRUE);

CREATE POLICY services_authenticated_read_published_or_admin
ON public.services FOR SELECT TO authenticated
USING (is_published = TRUE OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS services_admin_insert ON public.services;
CREATE POLICY services_admin_insert
ON public.services FOR INSERT TO authenticated
WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS services_admin_update ON public.services;
CREATE POLICY services_admin_update
ON public.services FOR UPDATE TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS services_admin_delete ON public.services;
CREATE POLICY services_admin_delete
ON public.services FOR DELETE TO authenticated
USING ((SELECT public.is_admin()));

-- Resources: same pattern as services.
DROP POLICY IF EXISTS resources_read_published_or_admin ON public.resources;
DROP POLICY IF EXISTS resources_read_public_published ON public.resources;
DROP POLICY IF EXISTS resources_read_authenticated_published_or_admin ON public.resources;
CREATE POLICY resources_read_public_published
ON public.resources FOR SELECT TO anon
USING (is_published = TRUE);

CREATE POLICY resources_read_authenticated_published_or_admin
ON public.resources FOR SELECT TO authenticated
USING (is_published = TRUE OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS resources_admin_insert ON public.resources;
CREATE POLICY resources_admin_insert
ON public.resources FOR INSERT TO authenticated
WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS resources_admin_update ON public.resources;
CREATE POLICY resources_admin_update
ON public.resources FOR UPDATE TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS resources_admin_delete ON public.resources;
CREATE POLICY resources_admin_delete
ON public.resources FOR DELETE TO authenticated
USING ((SELECT public.is_admin()));

-- Enquiries (checked after the triggers in section 5 have run):
-- * the owner is always the current session (NULL for visitors);
-- * contact enquiries carry no resource;
-- * resource enquiries need a signed-in user and a resolved resource.
-- Clients read only their own enquiries; admins read all and update status.
-- Nobody can delete enquiries through the API (history is kept).
DROP POLICY IF EXISTS enquiries_insert_contact_or_resource ON public.enquiries;
CREATE POLICY enquiries_insert_contact_or_resource
ON public.enquiries FOR INSERT TO anon, authenticated
WITH CHECK (
    user_id IS NOT DISTINCT FROM (SELECT auth.uid())
    AND (
        (
            source = 'contact_page'
            AND resource_id IS NULL
            AND resource_slug IS NULL
            AND resource_title IS NULL
        )
        OR
        (
            source = 'resource'
            AND (SELECT auth.uid()) IS NOT NULL
            AND resource_id IS NOT NULL
            AND resource_slug IS NOT NULL
            AND resource_title IS NOT NULL
        )
    )
);

DROP POLICY IF EXISTS enquiries_select_own_or_admin ON public.enquiries;
CREATE POLICY enquiries_select_own_or_admin
ON public.enquiries FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS enquiries_admin_update ON public.enquiries;
CREATE POLICY enquiries_admin_update
ON public.enquiries FOR UPDATE TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));

-- Consultation requests: public submission; clients see their own; admins manage.
DROP POLICY IF EXISTS consultation_requests_insert ON public.consultation_requests;
CREATE POLICY consultation_requests_insert
ON public.consultation_requests FOR INSERT TO anon, authenticated
WITH CHECK (user_id IS NOT DISTINCT FROM (SELECT auth.uid()));

DROP POLICY IF EXISTS consultation_requests_select_own_or_admin ON public.consultation_requests;
CREATE POLICY consultation_requests_select_own_or_admin
ON public.consultation_requests FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS consultation_requests_admin_update ON public.consultation_requests;
CREATE POLICY consultation_requests_admin_update
ON public.consultation_requests FOR UPDATE TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));

-- Saved resources: each authenticated user manages only their own saved rows.
DROP POLICY IF EXISTS saved_resources_select_own ON public.saved_resources;
CREATE POLICY saved_resources_select_own
ON public.saved_resources FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS saved_resources_insert_own ON public.saved_resources;
CREATE POLICY saved_resources_insert_own
ON public.saved_resources FOR INSERT TO authenticated
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
        SELECT 1
        FROM public.resources AS r
        WHERE r.id = resource_id
          AND r.is_published = TRUE
    )
);

DROP POLICY IF EXISTS saved_resources_delete_own ON public.saved_resources;
CREATE POLICY saved_resources_delete_own
ON public.saved_resources FOR DELETE TO authenticated
USING (user_id = (SELECT auth.uid()));

COMMIT;

-- ---------------------------------------------------------------------------
-- 11. Verification
-- ---------------------------------------------------------------------------
-- Automated: supabase/verification/rls_policies.test.sql checks every rule
-- above (anon, two clients, an admin, registration, deletion, constraints)
-- inside a transaction that is rolled back. How to run it, and the results,
-- are in docs/rls-policy-proposal.md.
--
-- Quick manual checks after applying to the dev project:
-- SELECT tablename, rowsecurity FROM pg_tables
-- WHERE schemaname = 'public'
--   AND tablename IN ('profiles','services','resources','enquiries',
--                     'consultation_requests','saved_resources');
--
-- SELECT tablename, policyname, roles, cmd, qual, with_check
-- FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname;
