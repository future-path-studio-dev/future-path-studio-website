-- Tests for the PROPOSED public.set_featured_resource()
-- (supabase/migrations/20261230000000_set_featured_resource.sql).
-- Run as a SUPERUSER on a DISPOSABLE database with the initial schema, PR #37's
-- reconciliation migration and the proposal applied. One transaction, rolled
-- back. Never run against a shared or hosted project.
-- Concurrency (two administrators at once) is tested separately with two
-- connections; see docs/CATALOGUE_ADMIN.md.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA featured_test;
GRANT USAGE ON SCHEMA featured_test TO PUBLIC;
SELECT set_config('featured_test.passed', '0', true), set_config('featured_test.failed', '0', true);

CREATE FUNCTION featured_test.record(ok BOOLEAN, label TEXT, detail TEXT DEFAULT NULL) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF ok THEN
        PERFORM set_config('featured_test.passed', (current_setting('featured_test.passed')::int + 1)::text, true);
        RAISE NOTICE 'PASS  %', label;
    ELSE
        PERFORM set_config('featured_test.failed', (current_setting('featured_test.failed')::int + 1)::text, true);
        RAISE NOTICE 'FAIL  %  -- %', label, coalesce(detail, '');
    END IF;
END $$;

CREATE FUNCTION featured_test.act_as(who UUID) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('role', 'none', true);
    PERFORM set_config('request.jwt.claims', '', true);
    IF who IS NULL THEN RETURN; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
END $$;

CREATE FUNCTION featured_test.call(p_slug TEXT, expected TEXT, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v TEXT; v_err TEXT;
BEGIN
    BEGIN v := public.set_featured_resource(p_slug); EXCEPTION WHEN OTHERS THEN v_err := SQLSTATE; END;
    PERFORM featured_test.record(coalesce(v, 'error:' || v_err) = expected, label, format('expected %s, got %s', expected, coalesce(v, 'error:' || v_err)));
END $$;

CREATE FUNCTION featured_test.featured() RETURNS TEXT LANGUAGE sql AS $$
    SELECT coalesce(string_agg(slug, ',' ORDER BY slug), 'none') FROM public.resources WHERE featured
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA featured_test TO PUBLIC;

-- Fixtures: three published resources in a known physical order plus a draft.
DELETE FROM public.saved_resources;
UPDATE public.resources SET featured = FALSE;
INSERT INTO public.resources (slug, title, category, is_published) VALUES
    ('ft-first', 'First', 'compliance', TRUE),
    ('ft-second', 'Second', 'compliance', TRUE),
    ('ft-last', 'Last', 'compliance', TRUE),
    ('ft-draft', 'Draft', 'compliance', FALSE);

SET LOCAL ROLE supabase_auth_admin;
INSERT INTO auth.users (id, email) VALUES
    ('00000000-0000-0000-0000-0000000000f1', 'ft-admin@example.test'),
    ('00000000-0000-0000-0000-0000000000f2', 'ft-client@example.test');
RESET ROLE;
UPDATE public.profiles SET role = 'admin' WHERE id = '00000000-0000-0000-0000-0000000000f1';

-- The single-statement design from DATA_CONTRACT.md §10, for the record.
UPDATE public.resources SET featured = TRUE WHERE slug = 'ft-last';
DO $$
BEGIN
    BEGIN
        UPDATE public.resources SET featured = (slug = 'ft-first') WHERE featured OR slug = 'ft-first';
        PERFORM featured_test.record(true, 'single-statement switch happened to succeed in this row order (order-dependent)');
    EXCEPTION WHEN unique_violation THEN
        PERFORM featured_test.record(true, 'single-statement switch fails with unique_violation (why the function is needed)');
    END;
END $$;
UPDATE public.resources SET featured = FALSE;

-- Administrator
SELECT featured_test.act_as('00000000-0000-0000-0000-0000000000f1');
SELECT featured_test.call('ft-last', 'ok', 'admin features the last row');
SELECT featured_test.record(featured_test.featured() = 'ft-last', 'only ft-last is featured', featured_test.featured());
SELECT featured_test.call('ft-first', 'ok', 'admin moves the flag to the first row (the order that breaks one UPDATE)');
SELECT featured_test.record(featured_test.featured() = 'ft-first', 'only ft-first is featured', featured_test.featured());
SELECT featured_test.call('ft-second', 'ok', 'admin moves the flag again');
SELECT featured_test.call('ft-second', 'ok', 'featuring the current featured resource again is a no-op');
SELECT featured_test.record(featured_test.featured() = 'ft-second', 'still exactly one featured row', featured_test.featured());
SELECT featured_test.call('ft-draft', 'not_found', 'an unpublished resource cannot be featured');
SELECT featured_test.call('no-such-slug', 'not_found', 'an unknown slug cannot be featured');
SELECT featured_test.record(featured_test.featured() = 'ft-second', 'a refused change leaves the featured resource as it was', featured_test.featured());
SELECT featured_test.call(NULL, 'cleared', 'admin can clear the featured resource explicitly');
SELECT featured_test.record(featured_test.featured() = 'none', 'nothing featured after clearing', featured_test.featured());
SELECT featured_test.call('ft-first', 'ok', 'admin features ft-first again');

-- Client and anonymous callers
SELECT featured_test.act_as('00000000-0000-0000-0000-0000000000f2');
SELECT featured_test.call('ft-last', 'error:42501', 'a client cannot change the featured resource');
SELECT featured_test.act_as(NULL);
SET LOCAL ROLE anon;
SELECT featured_test.call('ft-last', 'error:42501', 'anon cannot execute the function');
RESET ROLE;
SELECT featured_test.record(featured_test.featured() = 'ft-first', 'refused callers changed nothing', featured_test.featured());
SELECT featured_test.record(
    NOT has_function_privilege('anon', 'public.set_featured_resource(text)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'public.set_featured_resource(text)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.set_featured_resource(text)', 'EXECUTE'),
    'EXECUTE granted to authenticated only (anon and service_role revoked explicitly, also under Supabase default privileges)');

DO $$
DECLARE v_passed INT := current_setting('featured_test.passed')::int; v_failed INT := current_setting('featured_test.failed')::int;
BEGIN
    IF v_failed > 0 THEN RAISE EXCEPTION 'Featured resource tests: % passed, % FAILED', v_passed, v_failed; END IF;
    RAISE NOTICE 'Featured resource tests: all % passed', v_passed;
END $$;
ROLLBACK;
