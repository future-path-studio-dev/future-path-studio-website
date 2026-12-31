-- The Future Path Studio
-- Verification for 20261221000000_reconcile_resource_content_fields.sql.
--
-- Run on a DISPOSABLE local PostgreSQL database prepared with
-- supabase_local_shim.sql (+ optional supabase_local_shim_hosted_defaults.sql),
-- 20261127000000_initial_schema.sql and the reconciliation migration, as a
-- superuser of that local cluster (see docs/DATA_CONTRACT.md, "Local
-- verification"). Never run it on a Supabase project: it creates auth users.
-- Everything runs in one transaction that is rolled back.
--
-- Uses synthetic accounts and records only (example.com addresses).

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA rec_test;
GRANT USAGE ON SCHEMA rec_test TO PUBLIC;
CREATE TABLE rec_test.actors (name TEXT PRIMARY KEY, id UUID NOT NULL);
GRANT SELECT ON rec_test.actors TO PUBLIC;
SELECT set_config('rec_test.passed', '0', true), set_config('rec_test.failed', '0', true);

CREATE FUNCTION rec_test.record(ok BOOLEAN, label TEXT, detail TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF ok THEN
        PERFORM set_config('rec_test.passed', (current_setting('rec_test.passed')::int + 1)::text, true);
        RAISE NOTICE 'PASS  %', label;
    ELSE
        PERFORM set_config('rec_test.failed', (current_setting('rec_test.failed')::int + 1)::text, true);
        RAISE NOTICE 'FAIL  %  -- %', label, coalesce(detail, '');
    END IF;
END $$;

CREATE FUNCTION rec_test.act_as(who TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_id UUID;
BEGIN
    PERFORM set_config('role', 'none', true);
    PERFORM set_config('request.jwt.claims', '', true);
    IF who = 'superuser' THEN
        RETURN;
    ELSIF who = 'anon' THEN
        PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
        PERFORM set_config('role', 'anon', true);
    ELSE
        SELECT a.id INTO STRICT v_id FROM rec_test.actors AS a WHERE a.name = who;
        PERFORM set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
        PERFORM set_config('role', 'authenticated', true);
    END IF;
END $$;

-- The query must return exactly one value equal to `expected` (as text).
CREATE FUNCTION rec_test.equals(query TEXT, expected TEXT, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_value TEXT;
    v_err TEXT;
BEGIN
    BEGIN
        EXECUTE query INTO v_value;
    EXCEPTION WHEN OTHERS THEN
        v_err := SQLSTATE || ' ' || SQLERRM;
    END;
    PERFORM rec_test.record(v_err IS NULL AND v_value IS NOT DISTINCT FROM expected, label,
        coalesce(v_err, format('expected %s, got %s', coalesce(expected, 'null'), coalesce(v_value, 'null'))));
END $$;

-- The statement must fail with the given SQLSTATE.
CREATE FUNCTION rec_test.fails(stmt TEXT, expected_state TEXT, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_state TEXT;
BEGIN
    BEGIN
        EXECUTE stmt;
    EXCEPTION WHEN OTHERS THEN
        v_state := SQLSTATE;
    END;
    PERFORM rec_test.record(v_state IS NOT DISTINCT FROM expected_state, label || ' [' || coalesce(v_state, 'no error') || ']',
        format('expected %s', expected_state));
END $$;

-- The statement must succeed and touch exactly n rows.
CREATE FUNCTION rec_test.affects(stmt TEXT, expected BIGINT, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_rows BIGINT;
    v_err TEXT;
BEGIN
    BEGIN
        EXECUTE stmt;
        GET DIAGNOSTICS v_rows = ROW_COUNT;
    EXCEPTION WHEN OTHERS THEN
        v_err := SQLSTATE || ' ' || SQLERRM;
    END;
    PERFORM rec_test.record(v_err IS NULL AND v_rows = expected, label,
        coalesce(v_err, format('expected %s rows, got %s', expected, v_rows)));
END $$;

-- ---------------------------------------------------------------------------
-- 1. Structure (exact definitions)
-- ---------------------------------------------------------------------------

SELECT rec_test.equals($$
    SELECT string_agg(format('%s:%s:%s:%s', a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull,
                             coalesce(pg_get_expr(d.adbin, d.adrelid), 'none')), ' ' ORDER BY a.attname)
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = 'public.resources'::regclass AND a.attname IN ('meta', 'featured', 'sections', 'preview_slot')
$$, 'featured:boolean:t:false meta:text:f:none preview_slot:boolean:t:false sections:jsonb:f:none',
   'the four reconciled columns have the exact type, nullability and default');

SELECT rec_test.equals($$
    SELECT count(*)::text FROM pg_attribute
    WHERE attrelid = 'public.resources'::regclass AND attname IN ('meta', 'featured', 'sections', 'preview_slot')
      AND attgenerated = '' AND attidentity = ''
$$, '4', 'the four reconciled columns are ordinary columns (not generated, not identity)');

SELECT rec_test.equals($$
    SELECT string_agg(pg_get_indexdef(i.indexrelid), ' | ' ORDER BY c.relname)
    FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE i.indrelid = 'public.resources'::regclass
      AND c.relname IN ('resources_one_featured_idx', 'resources_published_created_at_idx')
$$, 'CREATE UNIQUE INDEX resources_one_featured_idx ON public.resources USING btree (featured) WHERE (featured = true) | CREATE INDEX resources_published_created_at_idx ON public.resources USING btree (created_at DESC) WHERE (is_published = true)',
   'both indexes exist with the exact definitions and predicates');

SELECT rec_test.equals($$
    SELECT count(*)::text FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE i.indrelid = 'public.resources'::regclass
      AND c.relname IN ('resources_one_featured_idx', 'resources_published_created_at_idx')
      AND i.indisvalid AND i.indisready AND i.indislive
$$, '2', 'both indexes are valid, ready and live');

SELECT rec_test.equals($$
    SELECT count(*)::text FROM pg_attribute
    WHERE attrelid = 'public.resources'::regclass AND attnum > 0 AND NOT attisdropped
$$, '12', 'resources has exactly 12 columns (8 original + 4 reconciled)');

SELECT rec_test.equals($$
    SELECT count(*)::text FROM pg_attribute
    WHERE attrelid = 'public.resources'::regclass AND attnum > 0 AND attacl IS NOT NULL
$$, '0', 'no column-level privileges on resources');

-- ---------------------------------------------------------------------------
-- 2. Synthetic fixtures (superuser)
-- ---------------------------------------------------------------------------

SELECT rec_test.act_as('superuser');

INSERT INTO auth.users (id, email) VALUES
    ('00000000-0000-0000-0000-0000000000c1', 'client.rec@example.com'),
    ('00000000-0000-0000-0000-0000000000a1', 'admin.rec@example.com');
INSERT INTO rec_test.actors (name, id) VALUES
    ('client', '00000000-0000-0000-0000-0000000000c1'),
    ('admin',  '00000000-0000-0000-0000-0000000000a1');
UPDATE public.profiles SET role = 'admin' WHERE id = '00000000-0000-0000-0000-0000000000a1';

-- Existing catalogue rows are left in place (this suite can run on a populated
-- copy); only the featured flag is cleared, inside this rolled-back transaction,
-- so the fixture below can be the single featured resource.
UPDATE public.resources SET featured = false WHERE featured;

INSERT INTO public.resources (id, title, slug, category, resource_type, is_published, meta, featured, sections, preview_slot) VALUES
    ('4e000000-0000-0000-0000-000000000001', 'Rec Published', 'rec-published', 'compliance', 'toolkit', true,
     'Synthetic meta', true, '[{"heading":"H","body":"B"}]', true),
    ('4e000000-0000-0000-0000-000000000002', 'Rec Hidden', 'rec-hidden', 'llnd', 'pack', false,
     'Hidden meta', false, NULL, false);

SELECT rec_test.fails($$
    INSERT INTO public.resources (title, slug, category, is_published, featured)
    VALUES ('Second featured', 'rec-second-featured', 'llnd', true, true)
$$, '23505', 'a second featured resource is rejected by resources_one_featured_idx');

-- ---------------------------------------------------------------------------
-- 3. Visitors (anon)
-- ---------------------------------------------------------------------------

SELECT rec_test.act_as('anon');
SELECT rec_test.equals($$
    SELECT string_agg(slug || ':' || meta || ':' || featured || ':' || preview_slot || ':' || jsonb_array_length(sections), ',')
    FROM public.resources WHERE slug LIKE 'rec-%'
$$, 'rec-published:Synthetic meta:true:true:1', 'anon reads the new columns of published resources only');
SELECT rec_test.equals($$ SELECT count(*)::text FROM public.resources WHERE slug = 'rec-hidden' $$, '0',
    'anon cannot read an unpublished resource');
SELECT rec_test.fails($$ INSERT INTO public.resources (title, slug, category) VALUES ('x', 'rec-anon', 'llnd') $$,
    '42501', 'anon cannot insert resources');
SELECT rec_test.fails($$ UPDATE public.resources SET featured = false WHERE slug = 'rec-published' $$,
    '42501', 'anon cannot update resources (including featured)');
SELECT rec_test.fails($$ UPDATE public.resources SET sections = '[]' WHERE slug = 'rec-published' $$,
    '42501', 'anon cannot update sections');
SELECT rec_test.fails($$ DELETE FROM public.resources WHERE slug = 'rec-published' $$,
    '42501', 'anon cannot delete resources');
SELECT rec_test.fails($$ SELECT public.is_admin() $$, '42501', 'anon cannot execute is_admin()');

-- ---------------------------------------------------------------------------
-- 4. Signed-in client
-- ---------------------------------------------------------------------------

SELECT rec_test.act_as('client');
SELECT rec_test.equals($$ SELECT public.is_admin()::text $$, 'false', 'is_admin() is false for a client');
SELECT rec_test.equals($$ SELECT string_agg(slug, ',') FROM public.resources WHERE slug LIKE 'rec-%' $$,
    'rec-published', 'a client reads published resources only');
SELECT rec_test.fails($$ INSERT INTO public.resources (title, slug, category) VALUES ('x', 'rec-client', 'llnd') $$,
    '42501', 'a client cannot insert resources');
SELECT rec_test.affects($$ UPDATE public.resources SET featured = false, meta = 'x' WHERE slug = 'rec-published' $$,
    0, 'a client update of featured/meta changes no rows');
SELECT rec_test.affects($$ UPDATE public.resources SET is_published = true WHERE slug = 'rec-hidden' $$,
    0, 'a client cannot publish a hidden resource');
SELECT rec_test.affects($$ DELETE FROM public.resources WHERE slug LIKE 'rec-%' $$,
    0, 'a client delete changes no rows');

-- ---------------------------------------------------------------------------
-- 5. Administrator (existing intended access)
-- ---------------------------------------------------------------------------

SELECT rec_test.act_as('admin');
SELECT rec_test.equals($$ SELECT public.is_admin()::text $$, 'true', 'is_admin() is true for an admin');
SELECT rec_test.equals($$ SELECT string_agg(slug, ',' ORDER BY slug) FROM public.resources WHERE slug LIKE 'rec-%' $$,
    'rec-hidden,rec-published', 'an admin reads published and unpublished resources');
SELECT rec_test.affects($$ UPDATE public.resources SET meta = 'Edited', sections = '[{"heading":"H2","bullets":["a"]}]', preview_slot = false
    WHERE slug = 'rec-hidden' $$, 1, 'an admin can update meta, sections and preview_slot');
SELECT rec_test.affects($$ UPDATE public.resources SET featured = (slug = 'rec-hidden'), is_published = true
    WHERE slug IN ('rec-published', 'rec-hidden') $$, 2, 'an admin can move the featured flag in one statement');
SELECT rec_test.equals($$ SELECT string_agg(slug, ',') FROM public.resources WHERE featured $$,
    'rec-hidden', '...leaving exactly one featured resource');
SELECT rec_test.affects($$ INSERT INTO public.resources (title, slug, category) VALUES ('Rec New', 'rec-new', 'llnd') $$,
    1, 'an admin can insert a resource');
SELECT rec_test.equals($$ SELECT featured || ':' || preview_slot || ':' || coalesce(meta, 'null') || ':' || coalesce(sections::text, 'null')
    FROM public.resources WHERE slug = 'rec-new' $$, 'false:false:null:null', 'defaults apply to a new resource');
SELECT rec_test.affects($$ DELETE FROM public.resources WHERE slug = 'rec-new' $$, 1, 'an admin can delete a resource');

-- ---------------------------------------------------------------------------
-- 6. An unpublished featured resource stays hidden
-- ---------------------------------------------------------------------------
-- Allowed by the schema (featured-must-be-published is an optional, deferred
-- rule), so public catalogue queries must not show it.

SELECT rec_test.affects($$ UPDATE public.resources SET is_published = false WHERE slug = 'rec-hidden' $$,
    1, 'an admin can unpublish the featured resource (it stays featured)');
SELECT rec_test.equals($$ SELECT string_agg(slug || ':' || featured || ':' || is_published, ',') FROM public.resources WHERE featured $$,
    'rec-hidden:true:false', '...the admin still sees it as featured and unpublished');

SELECT rec_test.act_as('anon');
SELECT rec_test.equals($$ SELECT count(*)::text FROM public.resources WHERE featured $$, '0',
    'anon: an unpublished featured resource is not returned by a featured query');
SELECT rec_test.equals($$ SELECT count(*)::text FROM public.resources WHERE is_published AND featured $$, '0',
    'anon: the published-only featured query returns nothing');
SELECT rec_test.equals($$ SELECT count(*)::text FROM public.resources WHERE slug = 'rec-hidden' $$, '0',
    'anon: the unpublished featured resource is not readable by slug');

SELECT rec_test.act_as('client');
SELECT rec_test.equals($$ SELECT count(*)::text FROM public.resources WHERE featured OR slug = 'rec-hidden' $$, '0',
    'client: the unpublished featured resource is not returned');

-- ---------------------------------------------------------------------------
-- Result
-- ---------------------------------------------------------------------------

SELECT rec_test.act_as('superuser');

DO $$
DECLARE
    v_passed INT := current_setting('rec_test.passed')::int;
    v_failed INT := current_setting('rec_test.failed')::int;
BEGIN
    IF v_failed > 0 THEN
        RAISE EXCEPTION 'Reconciliation tests: % passed, % FAILED', v_passed, v_failed;
    END IF;
    RAISE NOTICE 'Reconciliation tests: all % passed', v_passed;
END $$;

ROLLBACK;
