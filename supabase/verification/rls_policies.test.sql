-- RLS, grant, trigger and constraint tests for
-- supabase/migrations/20261127000000_initial_schema.sql, with the submission
-- gate (20261229000000_submission_gate.sql) applied on top.
--
-- Since the gate, anon and authenticated can no longer insert enquiries or
-- consultation requests directly. Legitimate submissions in this suite go
-- through the authorised path (the submit_* RPCs, with a token minted by
-- rls_test.mint exactly as the server does); scenarios the RPCs cannot
-- express (a resource enquiry by id with a message, the legacy source value,
-- widened grants) consume a gate for the same values first with
-- rls_test.open_gate, which is what the INSERT policy requires. Every former
-- direct-insert check also has an explicit "refused without a gate" twin.
--
-- Run as a SUPERUSER on a disposable database where the migration has been
-- applied (see docs/rls-policy-proposal.md, "Testing the migration").
-- Everything runs in one transaction that is rolled back at the end, so the
-- database is left exactly as it was.
--
-- Each check prints "PASS <label>" or "FAIL <label> -- <detail>" as a NOTICE.
-- The script raises an error at the end if any check failed.
--
-- Identities are simulated the way Supabase does it: SET ROLE to anon,
-- authenticated or service_role, with request.jwt.claims holding the JWT
-- claims (auth.uid() reads "sub"). New users are inserted into auth.users as
-- supabase_auth_admin, the role the Auth server uses.
--
-- Never run this against a shared or production project.

\set ON_ERROR_STOP on
BEGIN;

-- ---------------------------------------------------------------------------
-- Test helpers
-- ---------------------------------------------------------------------------

CREATE SCHEMA rls_test;
GRANT USAGE ON SCHEMA rls_test TO PUBLIC;

CREATE TABLE rls_test.actors (name TEXT PRIMARY KEY, id UUID NOT NULL);
GRANT SELECT ON rls_test.actors TO PUBLIC;

SELECT set_config('rls_test.passed', '0', true), set_config('rls_test.failed', '0', true);

-- Counters live in settings, which a rolled-back subtransaction would undo,
-- so record() is always called outside the EXCEPTION blocks below.
CREATE FUNCTION rls_test.record(ok BOOLEAN, label TEXT, detail TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF ok THEN
        PERFORM set_config('rls_test.passed', (current_setting('rls_test.passed')::int + 1)::text, true);
        RAISE NOTICE 'PASS  %', label;
    ELSE
        PERFORM set_config('rls_test.failed', (current_setting('rls_test.failed')::int + 1)::text, true);
        RAISE NOTICE 'FAIL  %  -- %', label, coalesce(detail, '');
    END IF;
END $$;

-- Switch identity: 'anon', 'service_role', 'superuser', 'auth_admin', or the
-- name of a row in rls_test.actors (an authenticated user).
CREATE FUNCTION rls_test.act_as(who TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_id UUID;
BEGIN
    PERFORM set_config('role', 'none', true);
    PERFORM set_config('request.jwt.claims', '', true);
    IF who = 'superuser' THEN
        RETURN;
    ELSIF who = 'auth_admin' THEN
        PERFORM set_config('role', 'supabase_auth_admin', true);
    ELSIF who IN ('anon', 'service_role') THEN
        PERFORM set_config('request.jwt.claims', json_build_object('role', who)::text, true);
        PERFORM set_config('role', who, true);
    ELSE
        SELECT a.id INTO STRICT v_id FROM rls_test.actors AS a WHERE a.name = who;
        PERFORM set_config('request.jwt.claims',
            json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
        PERFORM set_config('role', 'authenticated', true);
    END IF;
END $$;

CREATE FUNCTION rls_test.ok(cond BOOLEAN, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM rls_test.record(coalesce(cond, false), label, 'condition was ' || coalesce(cond::text, 'null'));
END $$;

-- The statement must succeed (its changes are kept).
CREATE FUNCTION rls_test.succeeds(stmt TEXT, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_err TEXT;
BEGIN
    BEGIN
        EXECUTE stmt;
    EXCEPTION WHEN OTHERS THEN
        v_err := SQLSTATE || ' ' || SQLERRM;
    END;
    PERFORM rls_test.record(v_err IS NULL, label, v_err);
END $$;

-- The statement must raise an error (optionally with a given SQLSTATE).
-- Its changes are rolled back.
CREATE FUNCTION rls_test.fails(stmt TEXT, label TEXT, expected_state TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_state TEXT;
    v_msg TEXT;
BEGIN
    BEGIN
        EXECUTE stmt;
    EXCEPTION WHEN OTHERS THEN
        v_state := SQLSTATE;
        v_msg := SQLERRM;
    END;
    IF v_state IS NULL THEN
        PERFORM rls_test.record(false, label, 'statement succeeded but should have failed');
    ELSIF expected_state IS NOT NULL AND v_state <> expected_state THEN
        PERFORM rls_test.record(false, label, format('expected %s, got %s %s', expected_state, v_state, v_msg));
    ELSE
        PERFORM rls_test.record(true, label || ' [' || v_state || ']');
    END IF;
END $$;

-- The statement (UPDATE/DELETE) must succeed and touch exactly n rows.
CREATE FUNCTION rls_test.affects(stmt TEXT, expected BIGINT, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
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
    IF v_err IS NOT NULL THEN
        PERFORM rls_test.record(false, label, v_err);
    ELSE
        PERFORM rls_test.record(v_rows = expected, label, format('expected %s rows, got %s', expected, v_rows));
    END IF;
END $$;

-- The query must return exactly one value equal to `expected` (compared as text).
CREATE FUNCTION rls_test.equals(query TEXT, expected TEXT, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_value TEXT;
    v_err TEXT;
BEGIN
    BEGIN
        EXECUTE query INTO v_value;
    EXCEPTION WHEN OTHERS THEN
        v_err := SQLSTATE || ' ' || SQLERRM;
    END;
    IF v_err IS NOT NULL THEN
        PERFORM rls_test.record(false, label, v_err);
    ELSE
        PERFORM rls_test.record(v_value IS NOT DISTINCT FROM expected, label,
            format('expected %s, got %s', coalesce(expected, 'null'), coalesce(v_value, 'null')));
    END IF;
END $$;

-- Returns the error message a statement raises (NULL if it succeeds).
CREATE FUNCTION rls_test.error_of(stmt TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE stmt;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN SQLERRM;
END $$;

-- Submission gate helpers. mint() plays the Next.js server: it signs a v2
-- token for the CURRENT identity and the given values with the test key.
-- SECURITY DEFINER only so API roles can call it (they cannot read the key).
CREATE FUNCTION rls_test.mint(p_action TEXT, p_payload TEXT[]) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_key BYTEA;
    v_exp TEXT := (floor(extract(epoch FROM now()))::bigint + 60)::text;
    v_nonce TEXT := gen_random_uuid()::text;
    v_sub TEXT := coalesce(auth.uid()::text, 'anon');
BEGIN
    SELECT k.secret INTO STRICT v_key FROM private.submission_gate_keys AS k WHERE k.key_id = 'rlstest';
    RETURN format('v2.rlstest.%s.%s.%s.%s', p_action, v_exp, v_nonce,
        encode(extensions.hmac(convert_to(concat_ws('|', 'v2', 'rlstest', p_action, v_exp, v_nonce, v_sub,
            private.submission_payload_digest(p_payload)), 'UTF8'), v_key, 'sha256'), 'hex'));
END $$;
-- Consumes a gate for these values as the current identity (like the first
-- statement of a submit_* RPC), so the next matching insert is authorised.
CREATE FUNCTION rls_test.open_gate(p_action TEXT, p_payload TEXT[]) RETURNS VOID LANGUAGE sql AS $$
    SELECT private.consume_submission_gate(rls_test.mint(p_action, p_payload), p_action, p_payload)
$$;
-- Removes consumed gates (the whole suite is one transaction; production
-- requests never share one).
CREATE FUNCTION rls_test.reset_gates() RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    DELETE FROM private.submission_gate_uses
$$;
GRANT EXECUTE ON FUNCTION rls_test.mint(TEXT, TEXT[]), rls_test.open_gate(TEXT, TEXT[]), rls_test.reset_gates() TO PUBLIC;

-- ---------------------------------------------------------------------------
-- Fixtures (as a trusted role)
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('superuser');

INSERT INTO private.submission_gate_keys (key_id, secret) VALUES ('rlstest', extensions.gen_random_bytes(32));

INSERT INTO public.services (id, title, slug, is_published) VALUES
    ('5e000000-0000-0000-0000-000000000001', 'RTO Compliance Consulting', 'rto-compliance-consulting', true),
    ('5e000000-0000-0000-0000-000000000002', 'Draft service', 'draft-service', false),
    ('5e000000-0000-0000-0000-000000000003', 'Validation Reviews', 'validation-moderation-reviews', true);

INSERT INTO public.resources (id, title, slug, category, is_published) VALUES
    ('7e000000-0000-0000-0000-000000000001', 'Compliance Starter Kits for New RTOs', 'compliance-starter-kits-for-new-rtos', 'compliance', true),
    ('7e000000-0000-0000-0000-000000000002', 'LLND Support Resources', 'llnd-support-resources', 'llnd', true),
    ('7e000000-0000-0000-0000-000000000003', 'Draft resource', 'draft-resource', 'compliance', false);

INSERT INTO rls_test.actors (name, id) VALUES
    ('client_a', '00000000-0000-0000-0000-00000000000a'),
    ('client_b', '00000000-0000-0000-0000-00000000000b'),
    ('admin',    '00000000-0000-0000-0000-0000000000ad'),
    ('mallory',  '00000000-0000-0000-0000-0000000000e1'),
    ('odd',      '00000000-0000-0000-0000-0000000000e2'),
    ('bare',     '00000000-0000-0000-0000-0000000000e3'),
    ('mover',    '00000000-0000-0000-0000-0000000000e4'),
    ('reuser',   '00000000-0000-0000-0000-0000000000e5'),
    ('sso',      '00000000-0000-0000-0000-0000000000e6');

-- ---------------------------------------------------------------------------
-- 1. Structure, grants and functions
-- ---------------------------------------------------------------------------

SELECT rls_test.equals($$
    SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relrowsecurity
      AND c.relname IN ('profiles','services','resources','enquiries','consultation_requests','saved_resources')
$$, '6', 'RLS is enabled on all six tables');

SELECT rls_test.equals($$
    SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef
      AND NOT coalesce(p.proconfig, '{}') @> ARRAY['search_path=""']
$$, '0', 'every SECURITY DEFINER function pins an empty search_path');

SELECT rls_test.equals($$
    SELECT string_agg(p.proname || ':' || r, ',' ORDER BY p.proname, r)
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN unnest(ARRAY['anon','authenticated']) AS r
    WHERE n.nspname = 'public' AND has_function_privilege(r, p.oid, 'EXECUTE') AND p.proname <> 'set_featured_resource'
$$, 'is_admin:authenticated,submit_consultation_request:anon,submit_consultation_request:authenticated,submit_contact_enquiry:anon,submit_contact_enquiry:authenticated,submit_resource_enquiry:authenticated',
   'anon can execute only the contact and booking submission RPCs; authenticated also is_admin() and the resource enquiry RPC (changed by the gate: was is_admin only)');

-- set_featured_resource comes from a separate migration (catalogue admin).
-- When present, only authenticated may execute it (it checks is_admin()).
SELECT rls_test.ok(
    to_regprocedure('public.set_featured_resource(text)') IS NULL
    OR (has_function_privilege('authenticated', 'public.set_featured_resource(text)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'public.set_featured_resource(text)', 'EXECUTE')
        AND NOT has_function_privilege('service_role', 'public.set_featured_resource(text)', 'EXECUTE')),
    'set_featured_resource, if migrated: EXECUTE for authenticated only (not anon, not service_role)');

SELECT rls_test.equals($$
    SELECT count(*) FROM pg_policies
    WHERE schemaname = 'public' AND 'anon' = ANY (roles)
      AND (coalesce(qual, '') || coalesce(with_check, '')) ILIKE '%is_admin%'
$$, '0', 'no policy that applies to anon calls is_admin()');

SELECT rls_test.equals($$
    SELECT string_agg(t || ':' || p, ',' ORDER BY t, p)
    FROM unnest(ARRAY['profiles','services','resources','enquiries','consultation_requests','saved_resources']) AS t
    CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS p
    WHERE has_table_privilege('anon', 'public.' || t, p)
$$, 'resources:SELECT,services:SELECT',
    'anon holds table-wide privileges only for SELECT on services and resources');

SELECT rls_test.equals($$
    SELECT string_agg(t, ',' ORDER BY t)
    FROM unnest(ARRAY['profiles','services','resources','enquiries','consultation_requests','saved_resources']) AS t
    WHERE has_table_privilege('authenticated', 'public.' || t, 'TRUNCATE')
       OR has_table_privilege('authenticated', 'public.' || t, 'TRIGGER')
       OR has_table_privilege('authenticated', 'public.' || t, 'REFERENCES')
$$, NULL, 'authenticated cannot TRUNCATE (which bypasses RLS), add triggers or reference any table');

SELECT rls_test.equals($$
    SELECT string_agg(c, ',' ORDER BY c)
    FROM unnest(ARRAY['id','user_id','status','created_at','resource_title']) AS c
    WHERE has_column_privilege('anon', 'public.enquiries', c, 'INSERT')
       OR has_column_privilege('authenticated', 'public.enquiries', c, 'INSERT')
$$, NULL, 'clients cannot supply id, user_id, status, created_at or resource_title for enquiries');

SELECT rls_test.equals($$
    SELECT string_agg(c, ',' ORDER BY c)
    FROM unnest(ARRAY['id','user_id','status','created_at']) AS c
    WHERE has_column_privilege('anon', 'public.consultation_requests', c, 'INSERT')
       OR has_column_privilege('authenticated', 'public.consultation_requests', c, 'INSERT')
$$, NULL, 'clients cannot supply id, user_id, status or created_at for consultation requests');

SELECT rls_test.equals($$
    SELECT string_agg(c, ',' ORDER BY c)
    FROM unnest(ARRAY['id','email','role','created_at','updated_at']) AS c
    WHERE has_column_privilege('authenticated', 'public.profiles', c, 'UPDATE')
$$, NULL, 'clients cannot update profile id, email, role or timestamps');

-- ---------------------------------------------------------------------------
-- 2. Registration creates a safe client profile
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('auth_admin');

SELECT rls_test.succeeds($$
    INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-00000000000a', 'a@example.com', '{"first_name":"  Alice ","last_name":"Anderson"}'),
    ('00000000-0000-0000-0000-00000000000b', 'b@example.com', '{"first_name":"Bob","last_name":"Brown"}'),
    ('00000000-0000-0000-0000-0000000000ad', 'admin@example.com', '{"first_name":"Ada","last_name":"Admin"}')
$$, 'registration of ordinary users succeeds');

SELECT rls_test.succeeds($$
    INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-0000000000e1', 'mallory@example.com',
     '{"first_name":"Mallory","last_name":"M","role":"admin","is_admin":true}')
$$, 'registration with role=admin in user metadata succeeds');

SELECT rls_test.succeeds(format($$
    INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-0000000000e2', 'odd@example.com',
     jsonb_build_object('first_name', %L, 'last_name', jsonb_build_object('nested', 1)))
$$, repeat('x', 500) || E'\u0007'), 'registration with an oversized first name and a non-text last name still succeeds');

SELECT rls_test.succeeds($$
    INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000e3', 'bare@example.com')
$$, 'registration without any name metadata succeeds');

SELECT rls_test.succeeds($$
    INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000e4', 'old@example.com')
$$, 'registration of a user who will change email succeeds');
SELECT rls_test.succeeds($$
    UPDATE auth.users SET email = 'new@example.com' WHERE id = '00000000-0000-0000-0000-0000000000e4'
$$, 'a user can change their Auth email');

SELECT rls_test.succeeds($$
    INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000e5', 'old@example.com')
$$, 'a released email address can be registered again by someone else');

-- Auth allows the same email on SSO identities; the profile copy must not block it.
SELECT rls_test.succeeds($$
    INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000e6', 'b@example.com')
$$, 'a second Auth identity with an existing email still registers');

SELECT rls_test.act_as('superuser');

SELECT rls_test.equals($$
    SELECT string_agg(first_name || '|' || last_name || '|' || email || '|' || role, ';' ORDER BY email)
    FROM public.profiles WHERE id IN ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b')
$$, 'Alice|Anderson|a@example.com|client;Bob|Brown|b@example.com|client',
    'profiles are created with trimmed names, the Auth email and role client');

SELECT rls_test.equals($$
    SELECT role FROM public.profiles WHERE id = '00000000-0000-0000-0000-0000000000e1'
$$, 'client', 'role metadata supplied at signup is ignored');

SELECT rls_test.equals($$
    SELECT char_length(first_name) || '|' || coalesce(last_name, 'null')
    FROM public.profiles WHERE id = '00000000-0000-0000-0000-0000000000e2'
$$, '100|null', 'oversized names are cut to 100 characters (control characters removed); non-text names become null');

SELECT rls_test.equals($$
    SELECT coalesce(first_name, 'null') || '|' || coalesce(last_name, 'null') || '|' || role
    FROM public.profiles WHERE id = '00000000-0000-0000-0000-0000000000e3'
$$, 'null|null|client', 'missing name metadata leaves the names empty');

SELECT rls_test.equals($$
    SELECT string_agg(email, ',' ORDER BY id) FROM public.profiles
    WHERE id IN ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-0000000000e5')
$$, 'new@example.com,old@example.com', 'profile email follows Auth email changes');

UPDATE public.profiles SET role = 'admin' WHERE id = '00000000-0000-0000-0000-0000000000ad';
SELECT rls_test.ok((SELECT role = 'admin' FROM public.profiles WHERE id = '00000000-0000-0000-0000-0000000000ad'),
    'a trusted database role (the table owner, as in the SQL editor) can promote an admin');

-- ---------------------------------------------------------------------------
-- 3. Anonymous visitors
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('anon');

SELECT rls_test.equals('SELECT string_agg(slug, '','' ORDER BY slug) FROM public.services',
    'rto-compliance-consulting,validation-moderation-reviews', 'anon sees only published services');
SELECT rls_test.equals('SELECT string_agg(slug, '','' ORDER BY slug) FROM public.resources',
    'compliance-starter-kits-for-new-rtos,llnd-support-resources', 'anon sees only published resources');
SELECT rls_test.equals($$SELECT count(*) FROM public.resources WHERE slug = 'draft-resource'$$, '0',
    'anon cannot fetch an unpublished resource by slug');

SELECT rls_test.fails('SELECT * FROM public.profiles', 'anon cannot read profiles', '42501');
SELECT rls_test.fails('SELECT * FROM public.enquiries', 'anon cannot read enquiries', '42501');
SELECT rls_test.fails('SELECT * FROM public.consultation_requests', 'anon cannot read consultation requests', '42501');
SELECT rls_test.fails('SELECT * FROM public.saved_resources', 'anon cannot read saved resources', '42501');
SELECT rls_test.fails('SELECT * FROM auth.users', 'anon cannot read auth.users', '42501');
SELECT rls_test.fails('SELECT public.is_admin()', 'anon cannot execute is_admin()', '42501');

SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message)
    VALUES ('contact-page', 'Vera', 'Visitor', 'vera@example.com', 'anon-contact', 'Hello')
$$, 'anon: a direct contact insert without a gate is refused', '42501');
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message)
    SELECT 'contact_page', 'Bulk', 'Bot', 'bot@example.com', 'anon-bulk', 'spam' FROM generate_series(1, 500)
$$, 'anon: a direct bulk insert of 500 contact enquiries is refused', '42501');

SELECT rls_test.succeeds($$
    SELECT public.submit_contact_enquiry(
        rls_test.mint('contact', ARRAY['Vera', 'Visitor', 'vera@example.com', 'anon-contact', 'Hello']),
        'Vera', 'Visitor', 'vera@example.com', 'anon-contact', 'Hello')
$$, 'anon can submit a contact enquiry through submit_contact_enquiry');

-- The trigger still maps the frontend value "contact-page" (gate for the same values).
SELECT rls_test.open_gate('contact', ARRAY['Vera', 'Visitor', 'vera@example.com', 'anon-contact-legacy', 'Hello']);
SELECT rls_test.succeeds($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message)
    VALUES ('contact-page', 'Vera', 'Visitor', 'vera@example.com', 'anon-contact-legacy', 'Hello')
$$, 'the frontend source value contact-page is still normalised (gated insert)');

SELECT rls_test.open_gate('contact', ARRAY['Vera', 'Visitor', 'vera@example.com', 'anon-returning', 'Hello']);
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message)
    VALUES ('contact_page', 'Vera', 'Visitor', 'vera@example.com', 'anon-returning', 'Hello')
    RETURNING id
$$, 'anon cannot read back what it inserted (RETURNING needs SELECT), even with a valid gate', '42501');
SELECT rls_test.reset_gates();

-- Privileged values: the insert must either be refused or stored safely.
SELECT rls_test.error_of($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message, status, created_at, user_id)
    VALUES ('contact-page', 'Eve', 'E', 'eve@example.com', 'anon-privileged', 'x', 'resolved', '2000-01-01',
            '00000000-0000-0000-0000-00000000000a')
$$);
SELECT rls_test.error_of($$
    INSERT INTO public.consultation_requests (first_name, last_name, email, status, created_at, user_id)
    VALUES ('Eve', 'E', 'eve@example.com', 'confirmed', '2000-01-01', '00000000-0000-0000-0000-00000000000a')
$$);

-- Same, without user_id, so the RLS policy alone cannot be what stops it.
SELECT rls_test.error_of($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message, status, created_at)
    VALUES ('contact-page', 'Eve', 'E', 'eve@example.com', 'anon-backdated', 'x', 'resolved', '2000-01-01')
$$);
SELECT rls_test.error_of($$
    INSERT INTO public.consultation_requests (first_name, last_name, email, status, created_at, message)
    VALUES ('Eve', 'E', 'eve@example.com', 'completed', '2000-01-01', 'anon-backdated')
$$);

SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, resource_slug, message)
    VALUES ('resource', 'compliance-starter-kits-for-new-rtos', 'x')
$$, 'anon cannot submit a resource enquiry');
SELECT rls_test.fails($$
    SELECT public.submit_resource_enquiry(rls_test.mint('resource_enquiry', ARRAY['compliance-starter-kits-for-new-rtos']), 'compliance-starter-kits-for-new-rtos')
$$, 'anon cannot execute submit_resource_enquiry, even with a token', '42501');
SELECT rls_test.open_gate('resource_enquiry', ARRAY['compliance-starter-kits-for-new-rtos']);
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, resource_slug) VALUES ('resource', 'compliance-starter-kits-for-new-rtos')
$$, 'anon cannot submit a resource enquiry even with a consumed gate (sign-in still required)', '42501');
SELECT rls_test.reset_gates();

SELECT rls_test.fails($$
    INSERT INTO public.consultation_requests (service_id, first_name, last_name, email, phone, preferred_date, message)
    VALUES ('5e000000-0000-0000-0000-000000000001', 'Vera', 'Visitor', 'vera@example.com', '0400 000 000', '2027-01-15', 'anon-consult')
$$, 'anon: a direct booking insert without a gate is refused', '42501');
SELECT rls_test.succeeds($$
    SELECT public.submit_consultation_request(
        rls_test.mint('booking', ARRAY['5e000000-0000-0000-0000-000000000001', 'Vera', 'Visitor', 'vera@example.com', '0400 000 000', '2027-01-15', 'anon-consult']),
        '5e000000-0000-0000-0000-000000000001', 'Vera', 'Visitor', 'vera@example.com', '0400 000 000', '2027-01-15', 'anon-consult')
$$, 'anon can submit a consultation request for a published service through submit_consultation_request');

SELECT rls_test.fails($$
    SELECT public.submit_consultation_request(
        rls_test.mint('booking', ARRAY['5e000000-0000-0000-0000-000000000002', 'Vera', 'Visitor', 'vera@example.com', NULL, NULL, NULL]),
        '5e000000-0000-0000-0000-000000000002', 'Vera', 'Visitor', 'vera@example.com', NULL, NULL, NULL)
$$, 'anon cannot request a consultation for an unpublished service, even with a valid token', '22023');

SELECT rls_test.fails($$UPDATE public.enquiries SET status = 'resolved'$$, 'anon cannot update enquiry status', '42501');
SELECT rls_test.fails($$INSERT INTO public.services (title, slug) VALUES ('x', 'x')$$, 'anon cannot create services', '42501');
SELECT rls_test.fails($$DELETE FROM public.resources$$, 'anon cannot delete resources', '42501');
SELECT rls_test.fails($$UPDATE public.resources SET is_published = true$$, 'anon cannot publish resources', '42501');

SELECT rls_test.act_as('superuser');

SELECT rls_test.equals($$
    SELECT source || '|' || status || '|' || coalesce(user_id::text, 'null') FROM public.enquiries WHERE subject = 'anon-contact'
$$, 'contact_page|new|null', 'anon contact enquiry is stored as contact_page, status new, no user');

SELECT rls_test.equals($$
    SELECT count(*) FROM public.enquiries
    WHERE subject = 'anon-privileged' AND (status <> 'new' OR created_at < '2020-01-01' OR user_id IS NOT NULL)
$$, '0', 'anon cannot set enquiry status, created_at or user_id');

SELECT rls_test.equals($$
    SELECT count(*) FROM public.consultation_requests
    WHERE first_name = 'Eve' AND (status <> 'pending' OR created_at < '2020-01-01' OR user_id IS NOT NULL)
$$, '0', 'anon cannot set consultation status, created_at or user_id');

SELECT rls_test.equals($$
    SELECT count(*) FROM public.enquiries WHERE subject = 'anon-backdated' AND (status <> 'new' OR created_at < '2020-01-01')
$$, '0', 'anon cannot back-date or pre-resolve an enquiry');
SELECT rls_test.equals($$
    SELECT count(*) FROM public.consultation_requests WHERE message = 'anon-backdated' AND (status <> 'pending' OR created_at < '2020-01-01')
$$, '0', 'anon cannot back-date or pre-complete a consultation request');

SELECT rls_test.equals($$
    SELECT status || '|' || coalesce(user_id::text, 'null') FROM public.consultation_requests WHERE message = 'anon-consult'
$$, 'pending|null', 'anon consultation request is stored as pending with no user');

-- ---------------------------------------------------------------------------
-- 4. Authenticated clients
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('client_a');

SELECT rls_test.equals('SELECT string_agg(email, '','') FROM public.profiles', 'a@example.com',
    'client A sees only their own profile');
SELECT rls_test.equals('SELECT public.is_admin()::text', 'false', 'is_admin() is false for a client');

SELECT rls_test.fails($$UPDATE public.profiles SET role = 'admin' WHERE id = auth.uid()$$,
    'client cannot promote themselves to admin', '42501');
SELECT rls_test.fails($$UPDATE public.profiles SET email = 'x@example.com' WHERE id = auth.uid()$$,
    'client cannot change their profile email directly', '42501');
SELECT rls_test.fails($$UPDATE public.profiles SET id = '00000000-0000-0000-0000-0000000000ad' WHERE id = auth.uid()$$,
    'client cannot change their profile id', '42501');
SELECT rls_test.fails($$INSERT INTO public.profiles (id, role) VALUES (gen_random_uuid(), 'admin')$$,
    'client cannot insert profiles', '42501');
SELECT rls_test.fails($$DELETE FROM public.profiles WHERE id = auth.uid()$$,
    'client cannot delete profiles', '42501');

SELECT rls_test.affects($$UPDATE public.profiles SET first_name = 'Alicia', organisation = 'Acme RTO' WHERE id = auth.uid()$$,
    1, 'client can update their own name and organisation');
SELECT rls_test.affects($$UPDATE public.profiles SET first_name = 'Hacked' WHERE id = '00000000-0000-0000-0000-00000000000b'$$,
    0, 'client cannot update another client''s profile');
SELECT rls_test.fails($$UPDATE public.profiles SET first_name = '   ' WHERE id = auth.uid()$$,
    'a blank first name is rejected', '23514');

SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message)
    VALUES ('contact-page', 'Alicia', 'Anderson', 'a@example.com', 'a-contact', 'From A')
$$, 'client: a direct contact insert without a gate is refused', '42501');
SELECT rls_test.succeeds($$
    SELECT public.submit_contact_enquiry(
        rls_test.mint('contact', ARRAY['Alicia', 'Anderson', 'a@example.com', 'a-contact', 'From A']),
        'Alicia', 'Anderson', 'a@example.com', 'a-contact', 'From A')
$$, 'client can submit a contact enquiry through submit_contact_enquiry');

SELECT rls_test.error_of($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message, user_id)
    VALUES ('contact-page', 'Alicia', 'Anderson', 'a@example.com', 'a-spoof', 'x', '00000000-0000-0000-0000-00000000000b')
$$);

-- Resource enquiry exactly as the current EnquiryDialog can send it: only the slug.
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, resource_slug) VALUES ('resource', 'compliance-starter-kits-for-new-rtos')
$$, 'client: a direct resource enquiry without a gate is refused', '42501');
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, resource_slug) SELECT 'resource', 'compliance-starter-kits-for-new-rtos' FROM generate_series(1, 100)
$$, 'client: a direct bulk insert of 100 resource enquiries is refused', '42501');
SELECT rls_test.succeeds($$
    SELECT public.submit_resource_enquiry(rls_test.mint('resource_enquiry', ARRAY['compliance-starter-kits-for-new-rtos']), 'compliance-starter-kits-for-new-rtos')
$$, 'client can submit a resource enquiry with only the resource slug, through submit_resource_enquiry (current dialog)');

-- By id: not expressible through the RPC (slug only); a gate for the
-- resource's slug authorises it, and the trigger still resolves the resource
-- and replaces the client-supplied name and email. The subject and message are
-- fixed by the contract (slug only): custom text is refused (changed by the
-- gate: a custom message used to be stored).
SELECT rls_test.open_gate('resource_enquiry', ARRAY['llnd-support-resources']);
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, resource_id, message, first_name, email)
    VALUES ('resource', '7e000000-0000-0000-0000-000000000002', 'Need LLND help', 'Spoofed', 'spoof@example.com')
$$, 'a resource enquiry with a custom message is refused, even with a gate for that resource', '42501');
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, resource_id, subject, first_name, email)
    VALUES ('resource', '7e000000-0000-0000-0000-000000000002', 'Custom subject', 'Spoofed', 'spoof@example.com')
$$, 'a resource enquiry with a custom subject is refused, even with a gate for that resource', '42501');
SELECT rls_test.succeeds($$
    INSERT INTO public.enquiries (source, resource_id, first_name, email)
    VALUES ('resource', '7e000000-0000-0000-0000-000000000002', 'Spoofed', 'spoof@example.com')
$$, 'client can submit a resource enquiry by id (gate for that resource; spoofed name and email are replaced)');
SELECT rls_test.reset_gates();

SELECT rls_test.fails($$
    SELECT public.submit_resource_enquiry(rls_test.mint('resource_enquiry', ARRAY['draft-resource']), 'draft-resource')
$$, 'client cannot enquire about an unpublished resource, even with a valid token', '22023');

SELECT rls_test.open_gate('resource_enquiry', ARRAY['llnd-support-resources']);
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, resource_id, resource_slug)
    VALUES ('resource', '7e000000-0000-0000-0000-000000000001', 'llnd-support-resources')
$$, 'a resource id and slug that point to different resources are rejected (gate for the slug)', '22023');
SELECT rls_test.reset_gates();

SELECT rls_test.ok(
    rls_test.error_of($$SELECT public.submit_resource_enquiry(rls_test.mint('resource_enquiry', ARRAY['draft-resource']), 'draft-resource')$$)
    = rls_test.error_of($$SELECT public.submit_resource_enquiry(rls_test.mint('resource_enquiry', ARRAY['no-such-resource']), 'no-such-resource')$$),
    'unpublished and non-existent resources give the same error (no existence leak)');

SELECT rls_test.fails($$
    INSERT INTO public.consultation_requests (service_id, first_name, last_name, email, message)
    VALUES ('5e000000-0000-0000-0000-000000000001', 'Alicia', 'Anderson', 'a@example.com', 'a-consult')
$$, 'client: a direct booking insert without a gate is refused', '42501');
SELECT rls_test.succeeds($$
    SELECT public.submit_consultation_request(
        rls_test.mint('booking', ARRAY['5e000000-0000-0000-0000-000000000001', 'Alicia', 'Anderson', 'a@example.com', NULL, NULL, 'a-consult']),
        '5e000000-0000-0000-0000-000000000001', 'Alicia', 'Anderson', 'a@example.com', NULL, NULL, 'a-consult')
$$, 'client can submit a consultation request through submit_consultation_request');

SELECT rls_test.succeeds($$
    INSERT INTO public.saved_resources (resource_id) VALUES ('7e000000-0000-0000-0000-000000000001'), ('7e000000-0000-0000-0000-000000000002')
$$, 'client can save published resources (user_id comes from the session)');
SELECT rls_test.fails($$INSERT INTO public.saved_resources (resource_id) VALUES ('7e000000-0000-0000-0000-000000000003')$$,
    'client cannot save an unpublished resource', '42501');
SELECT rls_test.fails($$
    INSERT INTO public.saved_resources (user_id, resource_id) VALUES ('00000000-0000-0000-0000-00000000000b', '7e000000-0000-0000-0000-000000000001')
$$, 'client cannot save a resource for another user', '42501');
SELECT rls_test.fails($$UPDATE public.saved_resources SET resource_id = '7e000000-0000-0000-0000-000000000003'$$,
    'client cannot edit saved-resource rows', '42501');

SELECT rls_test.affects($$UPDATE public.enquiries SET status = 'resolved'$$, 0,
    'client cannot change the status of any enquiry, even their own');
SELECT rls_test.affects($$UPDATE public.consultation_requests SET status = 'confirmed'$$, 0,
    'client cannot confirm their own consultation request');
SELECT rls_test.fails($$INSERT INTO public.resources (title, slug, category) VALUES ('x', 'x', 'x')$$,
    'client cannot create resources', '42501');
SELECT rls_test.affects($$UPDATE public.services SET title = 'Hacked'$$, 0, 'client cannot edit services');
SELECT rls_test.affects($$DELETE FROM public.resources$$, 0, 'client cannot delete resources');
SELECT rls_test.equals($$SELECT count(*) FROM public.resources WHERE NOT is_published$$, '0',
    'client cannot see unpublished resources');
SELECT rls_test.fails('TRUNCATE public.enquiries', 'client cannot TRUNCATE enquiries', '42501');

SELECT rls_test.act_as('superuser');

SELECT rls_test.equals($$
    SELECT source || '|' || user_id || '|' || status FROM public.enquiries WHERE subject = 'a-contact'
$$, 'contact_page|00000000-0000-0000-0000-00000000000a|new',
    'a signed-in client''s contact enquiry is linked to their account');
SELECT rls_test.equals($$
    SELECT count(*) FROM public.enquiries WHERE subject = 'a-spoof' AND user_id = '00000000-0000-0000-0000-00000000000b'
$$, '0', 'client cannot attribute an enquiry to another user');

SELECT rls_test.equals($$
    SELECT concat_ws('|', user_id, first_name, last_name, email, resource_id, resource_slug, resource_title, subject, message, status)
    FROM public.enquiries WHERE resource_slug = 'compliance-starter-kits-for-new-rtos'
$$, concat_ws('|', '00000000-0000-0000-0000-00000000000a', 'Alicia', 'Anderson', 'a@example.com',
    '7e000000-0000-0000-0000-000000000001', 'compliance-starter-kits-for-new-rtos', 'Compliance Starter Kits for New RTOs',
    'Resource enquiry: Compliance Starter Kits for New RTOs',
    'Sent with the "Enquire About This Resource" button. No message was added.', 'new'),
    'resource enquiry: identity from the profile, resource details resolved, subject and message filled in');

SELECT rls_test.equals($$
    SELECT first_name || '|' || email || '|' || message FROM public.enquiries WHERE resource_slug = 'llnd-support-resources'
$$, 'Alicia|a@example.com|Sent with the "Enquire About This Resource" button. No message was added.', 'client-supplied name and email on a resource enquiry are replaced; the message is the database default');

SELECT rls_test.equals($$
    SELECT user_id || '|' || status FROM public.consultation_requests WHERE message = 'a-consult'
$$, '00000000-0000-0000-0000-00000000000a|pending', 'a signed-in client''s consultation request is linked to their account');

SELECT rls_test.equals($$
    SELECT count(*) FROM public.saved_resources WHERE user_id = '00000000-0000-0000-0000-00000000000a'
$$, '2', 'saved resources belong to client A');

-- Client B
SELECT rls_test.act_as('client_b');

SELECT rls_test.equals('SELECT count(*) FROM public.enquiries', '0', 'client B cannot see client A''s enquiries');
SELECT rls_test.equals('SELECT count(*) FROM public.consultation_requests', '0', 'client B cannot see client A''s consultation requests');
SELECT rls_test.equals('SELECT count(*) FROM public.saved_resources', '0', 'client B cannot see client A''s saved resources');
SELECT rls_test.equals($$SELECT count(*) FROM public.profiles WHERE id = '00000000-0000-0000-0000-00000000000a'$$, '0',
    'client B cannot see client A''s profile');
SELECT rls_test.affects($$DELETE FROM public.saved_resources$$, 0, 'client B cannot delete client A''s saved resources');

SELECT rls_test.act_as('client_a');
SELECT rls_test.equals('SELECT count(*) FROM public.enquiries', '3', 'client A sees their own three enquiries, not anonymous ones');
SELECT rls_test.equals('SELECT count(*) FROM public.consultation_requests', '1', 'client A sees their own consultation request');
SELECT rls_test.affects($$DELETE FROM public.saved_resources WHERE resource_id = '7e000000-0000-0000-0000-000000000002'$$, 1,
    'client A can remove their own saved resource');

-- ---------------------------------------------------------------------------
-- 5. Admin
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('admin');

SELECT rls_test.equals('SELECT public.is_admin()::text', 'true', 'is_admin() is true for a verified admin');
SELECT rls_test.equals('SELECT count(*) FROM public.profiles', '9', 'admin can read all profiles');
SELECT rls_test.equals('SELECT count(*) FROM public.services', '3', 'admin sees unpublished services');
SELECT rls_test.equals('SELECT count(*) FROM public.resources', '3', 'admin sees unpublished resources');
SELECT rls_test.equals('SELECT count(*) > 3 FROM public.enquiries', 'true', 'admin can read all enquiries');
SELECT rls_test.equals('SELECT count(*) FROM public.consultation_requests', '2', 'admin can read all consultation requests');

SELECT rls_test.succeeds($$INSERT INTO public.services (title, slug, is_published) VALUES ('New service', 'new-service', false)$$,
    'admin can create services');
SELECT rls_test.affects($$UPDATE public.resources SET is_published = true WHERE slug = 'draft-resource'$$, 1,
    'admin can publish a resource');
SELECT rls_test.affects($$UPDATE public.enquiries SET status = 'in_progress' WHERE subject = 'a-contact'$$, 1,
    'admin can move an enquiry to in_progress');
SELECT rls_test.affects($$UPDATE public.consultation_requests SET status = 'confirmed' WHERE message = 'a-consult'$$, 1,
    'admin can confirm a consultation request');
SELECT rls_test.fails($$UPDATE public.enquiries SET status = 'archived' WHERE subject = 'a-contact'$$,
    'an invalid status is rejected', '23514');
SELECT rls_test.fails($$UPDATE public.enquiries SET message = 'edited' WHERE subject = 'a-contact'$$,
    'admin cannot rewrite what a client submitted', '42501');
SELECT rls_test.fails($$UPDATE public.profiles SET role = 'admin' WHERE id = '00000000-0000-0000-0000-00000000000b'$$,
    'admin cannot grant admin through the API (only trusted SQL can)', '42501');
SELECT rls_test.fails($$DELETE FROM public.enquiries$$, 'admin cannot delete enquiry history through the API', '42501');
SELECT rls_test.equals('SELECT count(*) FROM public.saved_resources', '0', 'admin does not see clients'' saved resources');

-- ---------------------------------------------------------------------------
-- 6. Deletion keeps history
-- ---------------------------------------------------------------------------

SELECT rls_test.affects($$DELETE FROM public.resources WHERE id = '7e000000-0000-0000-0000-000000000001'$$, 1,
    'admin can delete a resource that has enquiries');
SELECT rls_test.affects($$DELETE FROM public.services WHERE id = '5e000000-0000-0000-0000-000000000001'$$, 1,
    'admin can delete a service that has consultation requests');

SELECT rls_test.act_as('superuser');

SELECT rls_test.equals($$
    SELECT coalesce(resource_id::text, 'null') || '|' || resource_slug || '|' || resource_title
    FROM public.enquiries WHERE resource_slug = 'compliance-starter-kits-for-new-rtos'
$$, 'null|compliance-starter-kits-for-new-rtos|Compliance Starter Kits for New RTOs',
    'the enquiry survives resource deletion with its slug and title');
SELECT rls_test.equals($$
    SELECT count(*) FROM public.saved_resources WHERE resource_id = '7e000000-0000-0000-0000-000000000001'
$$, '0', 'saved-resource rows for a deleted resource are removed');
SELECT rls_test.equals($$
    SELECT count(*) || '|' || count(service_id) FROM public.consultation_requests WHERE message IN ('a-consult', 'anon-consult')
$$, '2|0', 'consultation requests survive service deletion');

SELECT rls_test.act_as('client_a');
SELECT rls_test.equals($$SELECT resource_title FROM public.enquiries WHERE source = 'resource' AND resource_id IS NULL$$,
    'Compliance Starter Kits for New RTOs', 'client A still sees the title of a deleted resource in their history');

SELECT rls_test.act_as('auth_admin');
SELECT rls_test.succeeds($$DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-00000000000a'$$,
    'deleting an Auth user succeeds');
SELECT rls_test.act_as('superuser');
SELECT rls_test.equals($$
    SELECT (SELECT count(*) FROM public.profiles WHERE id = '00000000-0000-0000-0000-00000000000a') || '|' ||
           (SELECT count(*) FROM public.enquiries WHERE email = 'a@example.com' AND user_id IS NULL)
$$, '0|3', 'deleting a user removes the profile but keeps their enquiries, unlinked');

-- ---------------------------------------------------------------------------
-- 7. Constraints
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('anon');

-- Through the RPC with VALID tokens, so the CHECK constraint (not the gate) is
-- what refuses each one.
SELECT rls_test.fails($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['V', 'V', 'not-an-email', 's', 'm']), 'V', 'V', 'not-an-email', 's', 'm')$$,
    'an invalid email address is rejected', '23514');
SELECT rls_test.fails(format($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['V', 'V', 'v@example.com', %1$L, 'm']), 'V', 'V', 'v@example.com', %1$L, 'm')$$, repeat('s', 151)),
    'a 151-character subject is rejected', '23514');
SELECT rls_test.fails(format($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['V', 'V', 'v@example.com', 's', %1$L]), 'V', 'V', 'v@example.com', 's', %1$L)$$, repeat('m', 5001)),
    'a 5001-character message is rejected', '23514');
SELECT rls_test.succeeds(format($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY[%1$L, %2$L, 'v@example.com', %3$L, %4$L]), %1$L, %2$L, 'v@example.com', %3$L, %4$L)$$, repeat('f', 100), repeat('l', 100), repeat('s', 150), repeat('m', 5000)),
    'values at the frontend maximum lengths are accepted');
SELECT rls_test.fails($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['   ', 'V', 'v@example.com', 's', 'm']), '   ', 'V', 'v@example.com', 's', 'm')$$,
    'a whitespace-only first name is rejected', '23514');
-- Not expressible through the RPC (it fixes the source): gated direct inserts.
SELECT rls_test.open_gate('contact', ARRAY['V', 'V', 'v@example.com', 's', 'm']);
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message)
    VALUES ('newsletter', 'V', 'V', 'v@example.com', 's', 'm')
$$, 'an unknown source is rejected (even with a gate for the same values)');
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, resource_slug, first_name, last_name, email, subject, message)
    VALUES ('contact-page', 'llnd-support-resources', 'V', 'V', 'v@example.com', 's', 'm')
$$, 'a contact enquiry cannot carry a resource (even with a gate for the same values)');
SELECT rls_test.reset_gates();
SELECT rls_test.fails(format($$
    SELECT public.submit_consultation_request(
        rls_test.mint('booking', ARRAY['5e000000-0000-0000-0000-000000000003', 'V', 'V', 'v@example.com', %1$L, NULL, NULL]),
        '5e000000-0000-0000-0000-000000000003', 'V', 'V', 'v@example.com', %1$L, NULL, NULL)
$$, repeat('1', 41)), 'a 41-character phone number is rejected', '23514');
SELECT rls_test.fails($$
    SELECT public.submit_consultation_request(
        rls_test.mint('booking', ARRAY['5e000000-0000-0000-0000-000000000003', 'V', 'V', 'bad email@example.com', NULL, NULL, NULL]),
        '5e000000-0000-0000-0000-000000000003', 'V', 'V', 'bad email@example.com', NULL, NULL, NULL)
$$, 'an email address with a space is rejected', '23514');

-- ---------------------------------------------------------------------------
-- 8. Second line of defence: the triggers still protect the data if a grant
--    is widened by mistake in a later migration (rolled back with the rest)
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('superuser');
GRANT INSERT ON public.enquiries, public.consultation_requests TO anon;
GRANT UPDATE ON public.profiles TO authenticated;

SELECT rls_test.act_as('anon');
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message, status, created_at, user_id)
    VALUES ('contact-page', 'W', 'W', 'w@example.com', 'widened-grant', 'x', 'resolved', '2000-01-01',
            '00000000-0000-0000-0000-00000000000b')
$$, 'widened grant: the gate still refuses an ungated insert', '42501');
-- With a gate for the ordinary values (the worst case: a server-minted token
-- plus a widened grant), the triggers still overwrite the privileged columns.
SELECT rls_test.open_gate('contact', ARRAY['W', 'W', 'w@example.com', 'widened-grant', 'x']);
SELECT rls_test.succeeds($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message, status, created_at, user_id)
    VALUES ('contact-page', 'W', 'W', 'w@example.com', 'widened-grant', 'x', 'resolved', '2000-01-01',
            '00000000-0000-0000-0000-00000000000b')
$$, 'widened grant: anon enquiry with privileged values is accepted (gated)...');
SELECT rls_test.open_gate('booking', ARRAY[NULL, 'W', 'W', 'w@example.com', NULL, NULL, 'widened-grant']);
SELECT rls_test.succeeds($$
    INSERT INTO public.consultation_requests (first_name, last_name, email, message, status, created_at, user_id)
    VALUES ('W', 'W', 'w@example.com', 'widened-grant', 'completed', '2000-01-01', '00000000-0000-0000-0000-00000000000b')
$$, 'widened grant: anon consultation with privileged values is accepted (gated)...');
SELECT rls_test.reset_gates();

SELECT rls_test.act_as('client_b');
SELECT rls_test.fails($$UPDATE public.profiles SET role = 'admin' WHERE id = auth.uid()$$,
    'widened grant: a client still cannot change their role', '42501');
SELECT rls_test.fails($$UPDATE public.profiles SET email = 'x@example.com' WHERE id = auth.uid()$$,
    'widened grant: a client still cannot change their profile email', '42501');

SELECT rls_test.act_as('superuser');
SELECT rls_test.equals($$
    SELECT status || '|' || (created_at > now() - interval '1 hour') || '|' || coalesce(user_id::text, 'null')
    FROM public.enquiries WHERE subject = 'widened-grant'
$$, 'new|true|null', '...but stored with status new, the real time and no user');
SELECT rls_test.equals($$
    SELECT status || '|' || (created_at > now() - interval '1 hour') || '|' || coalesce(user_id::text, 'null')
    FROM public.consultation_requests WHERE message = 'widened-grant'
$$, 'pending|true|null', '...but stored with status pending, the real time and no user');

-- ---------------------------------------------------------------------------
-- Result
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('superuser');

DO $$
DECLARE
    v_passed INT := current_setting('rls_test.passed')::int;
    v_failed INT := current_setting('rls_test.failed')::int;
BEGIN
    IF v_failed > 0 THEN
        RAISE EXCEPTION 'RLS tests: % passed, % FAILED', v_passed, v_failed;
    END IF;
    RAISE NOTICE 'RLS tests: all % passed', v_passed;
END $$;

ROLLBACK;
