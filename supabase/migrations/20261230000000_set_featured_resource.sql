-- ===========================================================================
-- MIGRATION, NOT APPLIED TO ANY HOSTED DATABASE. Applying it to hosted dev
-- needs separate approval. Depends on PR #37's migration
-- 20261221000000_reconcile_resource_content_fields.sql (resources.featured,
-- resources_one_featured_idx); the precondition below stops it otherwise.
--
-- Atomic featured-resource change for administrators (W6-B1).
--
-- Why not the single UPDATE proposed in DATA_CONTRACT.md §10
--   UPDATE resources SET featured = (slug = p_slug) WHERE featured OR slug = p_slug
-- PostgreSQL checks a non-deferrable unique index row by row. When the new
-- row is updated before the old one, both are briefly TRUE and the statement
-- fails with unique_violation on resources_one_featured_idx. Reproduced on a
-- disposable PostgreSQL 17.12 database (28/29 December 2026); whether it
-- fails depends on physical row order, so it would fail intermittently.
--
-- This function instead, in ONE transaction:
--   1. requires public.is_admin() (RLS would also stop a non-admin, but an
--      explicit 42501 is clearer than "0 rows");
--   2. takes a transaction-scoped advisory lock, so two administrators
--      changing the featured resource at the same time are serialised (each
--      statement after the lock sees the other's committed change);
--   3. clears the old featured row, then sets the new one.
-- Either both changes happen or neither does: there is never a moment with
-- two featured rows, and no failure leaves "no featured resource" behind
-- unless that was requested (p_slug NULL).
--
-- SECURITY INVOKER: runs as the calling administrator, so RLS on
-- public.resources still applies. No elevated privileges.
-- ===========================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.resources'::regclass AND attname = 'featured' AND NOT attisdropped)
       OR to_regclass('public.resources_one_featured_idx') IS NULL THEN
        RAISE EXCEPTION 'Apply 20261221000000_reconcile_resource_content_fields.sql (PR #37) before this migration';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.set_featured_resource(p_slug TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF NOT COALESCE((SELECT public.is_admin()), FALSE) THEN
        RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('public.resources.featured'));

    IF p_slug IS NULL THEN
        UPDATE public.resources SET featured = FALSE WHERE featured;
        RETURN 'cleared';
    END IF;

    -- Only a published resource can become featured.
    IF NOT EXISTS (SELECT 1 FROM public.resources AS r WHERE r.slug = p_slug AND r.is_published) THEN
        RETURN 'not_found';
    END IF;

    UPDATE public.resources SET featured = FALSE WHERE featured AND slug <> p_slug;
    UPDATE public.resources SET featured = TRUE WHERE slug = p_slug AND NOT featured;
    RETURN 'ok';
END;
$$;

-- Supabase's default privileges grant EXECUTE on new public functions
-- directly to anon, authenticated and service_role, so revoking from PUBLIC
-- alone would leave anon able to call this function. Revoke explicitly.
REVOKE ALL ON FUNCTION public.set_featured_resource(TEXT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_featured_resource(TEXT) TO authenticated;
