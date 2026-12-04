-- The Future Path Studio
-- Corrected initial database migration
-- Supersedes the earlier 20261127000000_initial_schema.sql draft.
--
-- IMPORTANT:
-- 1. Review with the team lead before applying.
-- 2. Apply ONLY to a clean future-path-studio-dev database.
-- 3. NEVER run this against the production project.
-- 4. Resource enquiries are restricted to authenticated users. The backend
--    must resolve the submitted resource slug to resources.id and set
--    user_id from the verified Supabase session (never from client input).
-- 5. Public contact enquiries remain available to visitors.
--
-- Frontend contract for contact enquiries:
-- first_name (1-100), last_name (1-100), email (1-254),
-- subject (1-150), message (1-5000), source='contact-page' from frontend; database normalises it to 'contact_page'.
--
-- Resource enquiry contract:
-- authenticated user, source='resource', resource_id resolved by the backend
-- from the submitted slug, and a non-empty message (1-5000 chars). The database
-- derives subject from the resource title if omitted, and derives identity/user_id
-- from the verified Auth session. The backend must send resource_id, message,
-- and may send subject; never accept user_id/name/email from client input.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    first_name TEXT CHECK (first_name IS NULL OR char_length(btrim(first_name)) <= 100),
    last_name TEXT CHECK (last_name IS NULL OR char_length(btrim(last_name)) <= 100),
    email TEXT UNIQUE CHECK (email IS NULL OR char_length(btrim(email)) <= 254),
    organisation TEXT CHECK (organisation IS NULL OR char_length(organisation) <= 200),
    -- Client-side users are never permitted to set or change this column.
    -- Admin role assignment must be performed by a trusted server/service-role process.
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
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    resource_id UUID REFERENCES public.resources(id) ON DELETE RESTRICT,
    resource_slug TEXT CHECK (resource_slug IS NULL OR char_length(resource_slug) <= 200),
    source TEXT NOT NULL DEFAULT 'contact_page'
        CHECK (source IN ('contact_page', 'resource')),
    first_name TEXT NOT NULL
        CHECK (char_length(btrim(first_name)) BETWEEN 1 AND 100),
    last_name TEXT NOT NULL
        CHECK (char_length(btrim(last_name)) BETWEEN 1 AND 100),
    email TEXT NOT NULL
        CHECK (char_length(btrim(email)) BETWEEN 1 AND 254),
    subject TEXT NOT NULL
        CHECK (char_length(btrim(subject)) BETWEEN 1 AND 150),
    message TEXT NOT NULL
        CHECK (char_length(btrim(message)) BETWEEN 1 AND 5000),
    status TEXT NOT NULL DEFAULT 'new'
        CHECK (status IN ('new', 'in_progress', 'resolved')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT enquiries_source_resource_check CHECK (
        (source = 'contact_page' AND resource_id IS NULL AND resource_slug IS NULL)
        OR
        (source = 'resource' AND resource_id IS NOT NULL AND resource_slug IS NOT NULL)
    )
);

CREATE TABLE IF NOT EXISTS public.consultation_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    service_id UUID REFERENCES public.services(id) ON DELETE SET NULL,
    first_name TEXT NOT NULL CHECK (char_length(btrim(first_name)) BETWEEN 1 AND 100),
    last_name TEXT NOT NULL CHECK (char_length(btrim(last_name)) BETWEEN 1 AND 100),
    email TEXT NOT NULL CHECK (char_length(btrim(email)) BETWEEN 1 AND 254),
    phone TEXT CHECK (phone IS NULL OR char_length(phone) <= 40),
    preferred_date DATE,
    message TEXT CHECK (message IS NULL OR char_length(message) <= 5000),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'confirmed', 'completed', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.saved_resources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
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
-- 3. updated_at maintenance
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

-- ---------------------------------------------------------------------------
-- 4. Safe profile creation after Supabase Auth registration
-- The trigger supplies role='client' and ignores user-supplied role metadata.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.profiles (id, first_name, last_name, email, role)
    VALUES (
        NEW.id,
        NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data ->> 'first_name'), ''),
        NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data ->> 'last_name'), ''),
        NEW.email,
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

-- ---------------------------------------------------------------------------
-- 5. Derive resource-enquiry identity from the authenticated account
-- The resource enquiry frontend does not collect an email address. For
-- source='resource', this trigger ignores client-supplied identity fields,
-- obtains the identity from the signed-in account, and validates that the
-- referenced resource exists and is published.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.prepare_resource_enquiry()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id UUID;
    v_first_name TEXT;
    v_last_name TEXT;
    v_email TEXT;
    v_resource_slug TEXT;
    v_resource_title TEXT;
BEGIN
    -- Frontend currently uses 'contact-page'; store the canonical DB value.
    IF NEW.source = 'contact-page' THEN
        NEW.source := 'contact_page';
    END IF;

    IF NEW.source = 'resource' THEN
        v_user_id := auth.uid();

        IF v_user_id IS NULL THEN
            RAISE EXCEPTION 'Sign-in is required to submit a resource enquiry';
        END IF;

        SELECT
            COALESCE(NULLIF(pg_catalog.btrim(p.first_name), ''), 'Client'),
            COALESCE(NULLIF(pg_catalog.btrim(p.last_name), ''), 'User'),
            COALESCE(NULLIF(pg_catalog.btrim(p.email), ''), u.email)
        INTO v_first_name, v_last_name, v_email
        FROM auth.users AS u
        LEFT JOIN public.profiles AS p ON p.id = u.id
        WHERE u.id = v_user_id;

        IF v_email IS NULL OR pg_catalog.char_length(pg_catalog.btrim(v_email)) = 0 THEN
            RAISE EXCEPTION 'A valid email address is required on the account';
        END IF;

        SELECT r.slug, r.title
        INTO v_resource_slug, v_resource_title
        FROM public.resources AS r
        WHERE r.id = NEW.resource_id
          AND r.is_published = TRUE;

        IF v_resource_slug IS NULL THEN
            RAISE EXCEPTION 'The selected resource does not exist or is not published';
        END IF;

        -- Subject is derived from the resource title if the UI does not ask for it.
        IF NEW.subject IS NULL OR pg_catalog.char_length(pg_catalog.btrim(NEW.subject)) = 0 THEN
            NEW.subject := 'Resource enquiry: ' || v_resource_title;
        END IF;

        IF NEW.message IS NULL OR pg_catalog.char_length(pg_catalog.btrim(NEW.message)) = 0 THEN
            RAISE EXCEPTION 'A message is required for a resource enquiry';
        END IF;

        NEW.user_id := v_user_id;
        NEW.first_name := v_first_name;
        NEW.last_name := v_last_name;
        NEW.email := v_email;
        NEW.resource_slug := v_resource_slug;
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
-- 6. Force safe initial statuses on all public submissions
-- BEFORE INSERT triggers overwrite any status supplied by a client. Admins
-- may change status later through the authenticated admin-only UPDATE policy.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_initial_request_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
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
-- 7. Trusted admin check
-- SECURITY DEFINER avoids recursive RLS evaluation when policies inspect
-- profiles. The function has a fixed empty search_path and schema-qualified
-- object references.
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

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. Enable RLS on every exposed table
-- ---------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consultation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_resources ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 9. Remove default broad table privileges and grant only required actions
-- ---------------------------------------------------------------------------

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

GRANT INSERT ON public.enquiries, public.consultation_requests TO anon, authenticated;
GRANT SELECT ON public.enquiries, public.consultation_requests TO authenticated;
GRANT UPDATE (status) ON public.enquiries, public.consultation_requests TO authenticated;

GRANT SELECT, INSERT, DELETE ON public.saved_resources TO authenticated;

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
-- No client UPDATE grant exists for role or email.

-- Services: anonymous users see published rows only. Authenticated users
-- see published rows; admins can also see unpublished rows.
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

-- Resources: anonymous users see published rows only. Authenticated users
-- see published rows; admins can also see unpublished rows.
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

-- Enquiries:
-- * Visitors may submit contact-page enquiries only.
-- * Resource enquiries require a signed-in user, a real resource FK, and
--   user_id matching the verified Supabase session.
-- * Clients read only their own enquiries; admins can read/update all.
DROP POLICY IF EXISTS enquiries_insert_contact_or_resource ON public.enquiries;
CREATE POLICY enquiries_insert_contact_or_resource
ON public.enquiries FOR INSERT TO anon, authenticated
WITH CHECK (
    (
        source = 'contact_page'
        AND resource_id IS NULL
        AND resource_slug IS NULL
        AND (user_id IS NULL OR user_id = (SELECT auth.uid()))
    )
    OR
    (
        source = 'resource'
        AND resource_id IS NOT NULL
        AND resource_slug IS NOT NULL
        AND (SELECT auth.uid()) IS NOT NULL
        AND user_id = (SELECT auth.uid())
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
WITH CHECK (user_id IS NULL OR user_id = (SELECT auth.uid()));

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
-- 11. Post-migration verification checklist (run separately after applying)
-- ---------------------------------------------------------------------------
-- A. Confirm RLS is enabled:
-- SELECT schemaname, tablename, rowsecurity
-- FROM pg_tables
-- WHERE schemaname = 'public'
--   AND tablename IN ('profiles','services','resources','enquiries',
--                     'consultation_requests','saved_resources');
--
-- B. Confirm policies:
-- SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
-- FROM pg_policies
-- WHERE schemaname = 'public'
-- ORDER BY tablename, policyname;
--
-- C. Test with separate anon, client A, client B and admin sessions:
--    - anon can read only published services/resources and submit contact enquiry;
--    - anon cannot submit a resource enquiry or read private enquiries;
--    - client A cannot read client B's profile/enquiries/consultations/saved rows;
--    - client cannot change own role to admin;
--    - client can save/delete only own resources;
--    - admin can manage services/resources and update enquiry/request status.
--    - anon SELECT policies do not invoke is_admin(); authenticated SELECT does.
--    - client-supplied status is overwritten to new/pending on insert.
--    - frontend source='contact-page' is normalised to 'contact_page'.
--    - linked resources cannot be deleted (ON DELETE RESTRICT); unpublish/archive instead.
--
-- D. Test a new Auth registration to confirm the profile trigger creates a
--    client profile. Test invalid/overlength enquiry values are rejected.
--
-- E. Resource enquiry payload contract: { source: 'resource', resource_id,
--    message, subject? }. The backend resolves resource_id from slug.
-- F. This script has not been executed against a database. Verify it on a
--    clean local/development database before requesting approval.
