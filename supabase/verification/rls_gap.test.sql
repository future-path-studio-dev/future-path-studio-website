-- Gap tests for supabase/migrations/20261127000000_initial_schema.sql
-- Complements rls_policies.test.sql. Covers what the hosted smoke tests on
-- future-path-studio-dev could not (docs/hosted-dev-verification.md):
--   1. client-role privileges are the same under old and current Supabase defaults
--   2. service_role privileges (differ between the two defaults)
--   3. TRUNCATE for every client role and table
--   4. client B's own writes
--   5. Auth triggers: email sync and account deletion
--   6. constraint boundaries
--   7. trigger protection when grants are widened by mistake
--
-- Run as a SUPERUSER on a DISPOSABLE database prepared with
-- supabase_local_shim.sql (optionally followed by
-- supabase_local_shim_hosted_defaults.sql) and the migration. Everything runs
-- in one transaction that is rolled back. Each check prints PASS or FAIL as a
-- NOTICE; the script raises an error at the end if any check failed.
--
-- With the submission gate (20261229000000_submission_gate.sql) applied,
-- enquiries and consultation requests are written through the submit_* RPCs
-- (or after rls_test.open_gate for scenarios the RPCs cannot express), as in
-- rls_policies.test.sql.
--
-- Never run this against a shared, hosted or production project.

\set ON_ERROR_STOP on
BEGIN;

-- ---------------------------------------------------------------------------
-- Test helpers (same behaviour as rls_policies.test.sql)
-- ---------------------------------------------------------------------------

CREATE SCHEMA rls_test;
GRANT USAGE ON SCHEMA rls_test TO PUBLIC;
CREATE TABLE rls_test.actors (name TEXT PRIMARY KEY, id UUID NOT NULL);
GRANT SELECT ON rls_test.actors TO PUBLIC;

SELECT set_config('rls_test.passed', '0', true), set_config('rls_test.failed', '0', true);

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

-- The statement must succeed; its changes are then undone.
CREATE FUNCTION rls_test.succeeds_undone(stmt TEXT, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_err TEXT;
BEGIN
    BEGIN
        EXECUTE stmt;
        RAISE EXCEPTION 'rls_test_undo';
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'rls_test_undo' THEN
            v_err := SQLSTATE || ' ' || SQLERRM;
        END IF;
    END;
    PERFORM rls_test.record(v_err IS NULL, label, v_err);
END $$;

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

-- Which default privileges was the migration applied under?
SELECT set_config('rls_test.mode',
    CASE WHEN EXISTS (
        SELECT 1 FROM pg_default_acl
        WHERE defaclrole = 'postgres'::regrole AND defaclnamespace = 'public'::regnamespace
          AND defaclobjtype = 'r' AND defaclacl::text LIKE '%service_role=Dxtm/%')
    THEN 'hosted' ELSE 'legacy' END, true);

DO $$ BEGIN RAISE NOTICE 'Default privileges: %', current_setting('rls_test.mode'); END $$;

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
-- Fixtures
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('superuser');
INSERT INTO private.submission_gate_keys (key_id, secret) VALUES ('rlstest', extensions.gen_random_bytes(32));

INSERT INTO public.services (id, title, slug, is_published) VALUES
    ('5f000000-0000-0000-0000-000000000001', 'Gap published service', 'gap-service', true),
    ('5f000000-0000-0000-0000-000000000002', 'Gap draft service', 'gap-draft-service', false);
INSERT INTO public.resources (id, title, slug, category, is_published) VALUES
    ('7f000000-0000-0000-0000-000000000001', 'Gap Resource One', 'gap-resource-one', 'compliance', true),
    ('7f000000-0000-0000-0000-000000000002', 'Gap Resource Two', 'gap-resource-two', 'compliance', true),
    ('7f000000-0000-0000-0000-000000000003', 'Gap Draft Resource', 'gap-draft-resource', 'compliance', false);

INSERT INTO rls_test.actors (name, id) VALUES
    ('client_a', '10000000-0000-0000-0000-00000000000a'),
    ('client_b', '10000000-0000-0000-0000-00000000000b'),
    ('admin',    '10000000-0000-0000-0000-0000000000ad'),
    ('phone',    '10000000-0000-0000-0000-0000000000f1'),
    ('mover',    '10000000-0000-0000-0000-0000000000f2'),
    ('leaver',   '10000000-0000-0000-0000-0000000000f3');

SELECT rls_test.act_as('auth_admin');
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('10000000-0000-0000-0000-00000000000a', 'gap-a@example.com', '{"first_name":"Alice","last_name":"Gap"}'),
    ('10000000-0000-0000-0000-00000000000b', 'gap-b@example.com', '{"first_name":"Bob","last_name":"Gap"}'),
    ('10000000-0000-0000-0000-0000000000ad', 'gap-admin@example.com', '{"first_name":"Ada","last_name":"Gap"}'),
    ('10000000-0000-0000-0000-0000000000f2', 'gap-mover@example.com', '{"first_name":"Mo","last_name":"Gap"}'),
    ('10000000-0000-0000-0000-0000000000f3', 'gap-leaver@example.com', '{"first_name":"Lee","last_name":"Gap"}');

SELECT rls_test.act_as('superuser');
UPDATE public.profiles SET role = 'admin' WHERE id = '10000000-0000-0000-0000-0000000000ad';

-- Client A's records, used as "other user's data" in section 4.
SELECT rls_test.act_as('client_a');
SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['Alice', 'Gap', 'gap-a@example.com', 'gap-a-contact', 'From A']), 'Alice', 'Gap', 'gap-a@example.com', 'gap-a-contact', 'From A');
INSERT INTO public.saved_resources (resource_id) VALUES ('7f000000-0000-0000-0000-000000000001');

-- ---------------------------------------------------------------------------
-- 1. Client-role privileges do not depend on Supabase's default privileges
--    (expected values match the hosted dev snapshot)
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('superuser');

SELECT rls_test.equals($$
    SELECT string_agg(t || ':' || p, ',' ORDER BY t, p)
    FROM unnest(ARRAY['profiles','services','resources','enquiries','consultation_requests','saved_resources']) AS t
    CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) AS p
    WHERE has_table_privilege('anon', 'public.' || t, p)
$$, 'resources:SELECT,services:SELECT', 'anon table-wide privileges (incl. MAINTAIN) match hosted dev');

SELECT rls_test.equals($$
    SELECT string_agg(t || ':' || p, ',' ORDER BY t, p)
    FROM unnest(ARRAY['profiles','services','resources','enquiries','consultation_requests','saved_resources']) AS t
    CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) AS p
    WHERE has_table_privilege('authenticated', 'public.' || t, p)
$$, 'consultation_requests:SELECT,enquiries:SELECT,profiles:SELECT,resources:DELETE,resources:INSERT,resources:SELECT,resources:UPDATE,saved_resources:DELETE,saved_resources:SELECT,services:DELETE,services:INSERT,services:SELECT,services:UPDATE',
    'authenticated table-wide privileges (incl. MAINTAIN) match hosted dev');

SELECT rls_test.equals($$
    SELECT string_agg(p.proname || ':' || r, ',' ORDER BY p.proname, r)
    FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated']) AS r
    WHERE p.pronamespace = 'public'::regnamespace AND has_function_privilege(r, p.oid, 'EXECUTE') AND p.proname <> 'set_featured_resource'
$$, 'is_admin:authenticated,submit_consultation_request:anon,submit_consultation_request:authenticated,submit_contact_enquiry:anon,submit_contact_enquiry:authenticated,submit_resource_enquiry:authenticated',
   'function EXECUTE for client roles: is_admin plus the three submission RPCs (hosted dev today: is_admin only; changes when the gate migration is applied)');

-- set_featured_resource comes from a separate migration (catalogue admin).
-- When present, only authenticated may execute it (it checks is_admin()).
SELECT rls_test.ok(
    to_regprocedure('public.set_featured_resource(text)') IS NULL
    OR (has_function_privilege('authenticated', 'public.set_featured_resource(text)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'public.set_featured_resource(text)', 'EXECUTE')
        AND NOT has_function_privilege('service_role', 'public.set_featured_resource(text)', 'EXECUTE')),
    'set_featured_resource, if migrated: EXECUTE for authenticated only (not anon, not service_role)');

-- ---------------------------------------------------------------------------
-- 2. service_role
-- ---------------------------------------------------------------------------

SELECT rls_test.ok((SELECT rolbypassrls AND NOT rolsuper FROM pg_roles WHERE rolname = 'service_role'),
    'service_role bypasses RLS and is not a superuser');

-- Current (hosted) defaults: only TRUNCATE, REFERENCES, TRIGGER, MAINTAIN.
SELECT rls_test.equals($$
    SELECT count(*) FROM unnest(ARRAY['profiles','services','resources','enquiries','consultation_requests','saved_resources']) AS t
    WHERE (SELECT string_agg(p, ',' ORDER BY p) FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) AS p
           WHERE has_table_privilege('service_role', 'public.' || t, p)) = 'MAINTAIN,REFERENCES,TRIGGER,TRUNCATE'
$$, '6', 'hosted defaults: service_role holds only TRUNCATE, REFERENCES, TRIGGER, MAINTAIN on all six tables')
WHERE current_setting('rls_test.mode') = 'hosted';

-- Older defaults: everything.
SELECT rls_test.equals($$
    SELECT count(*) FROM unnest(ARRAY['profiles','services','resources','enquiries','consultation_requests','saved_resources']) AS t
    WHERE (SELECT bool_and(has_table_privilege('service_role', 'public.' || t, p))
           FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) AS p)
$$, '6', 'legacy defaults: service_role holds SELECT, INSERT, UPDATE, DELETE on all six tables')
WHERE current_setting('rls_test.mode') = 'legacy';

SELECT rls_test.act_as('service_role');
SELECT rls_test.fails('SELECT count(*) FROM public.profiles', 'hosted defaults: service_role cannot read profiles (as seen on dev)', '42501')
WHERE current_setting('rls_test.mode') = 'hosted';
SELECT rls_test.fails($$INSERT INTO public.services (title, slug) VALUES ('x', 'gap-sr')$$,
    'hosted defaults: service_role cannot insert services', '42501')
WHERE current_setting('rls_test.mode') = 'hosted';
SELECT rls_test.succeeds_undone('TRUNCATE public.saved_resources',
    'hosted defaults: service_role CAN truncate (residual default privilege, bypasses RLS)')
WHERE current_setting('rls_test.mode') = 'hosted';
SELECT rls_test.equals('SELECT count(*) FROM public.profiles', '5',
    'legacy defaults: service_role reads every profile (bypasses RLS)')
WHERE current_setting('rls_test.mode') = 'legacy';

-- ---------------------------------------------------------------------------
-- 3. TRUNCATE is refused for every client role on every table
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('anon');
SELECT rls_test.fails(format('TRUNCATE public.%I', t), format('anon cannot TRUNCATE %s', t), '42501')
FROM unnest(ARRAY['profiles','services','resources','enquiries','consultation_requests','saved_resources']) AS t;

SELECT rls_test.act_as('client_b');
SELECT rls_test.fails(format('TRUNCATE public.%I', t), format('client cannot TRUNCATE %s', t), '42501')
FROM unnest(ARRAY['profiles','services','resources','enquiries','consultation_requests','saved_resources']) AS t;

SELECT rls_test.act_as('admin');
SELECT rls_test.fails(format('TRUNCATE public.%I', t), format('admin cannot TRUNCATE %s', t), '42501')
FROM unnest(ARRAY['profiles','services','resources','enquiries','consultation_requests','saved_resources']) AS t;

-- ---------------------------------------------------------------------------
-- 4. Client B's own writes
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('client_b');

SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message)
    VALUES ('contact-page', 'Bob', 'Gap', 'gap-b@example.com', 'gap-b-contact', 'From B')
$$, 'client B: a direct contact insert without a gate is refused', '42501');
SELECT rls_test.succeeds($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['Bob', 'Gap', 'gap-b@example.com', 'gap-b-contact', 'From B']), 'Bob', 'Gap', 'gap-b@example.com', 'gap-b-contact', 'From B')$$,
    'client B can submit a contact enquiry through submit_contact_enquiry');
SELECT rls_test.open_gate('resource_enquiry', ARRAY['gap-resource-two']);
SELECT rls_test.succeeds($$
    INSERT INTO public.enquiries (source, resource_id, first_name, email)
    VALUES ('resource', '7f000000-0000-0000-0000-000000000002', 'Spoofed', 'spoof@example.com')
$$, 'client B can submit a resource enquiry by id (gate for that resource)');
SELECT rls_test.reset_gates();
SELECT rls_test.fails($$
    INSERT INTO public.consultation_requests (service_id, first_name, last_name, email, message)
    VALUES ('5f000000-0000-0000-0000-000000000001', 'Bob', 'Gap', 'gap-b@example.com', 'gap-b-consult')
$$, 'client B: a direct booking insert without a gate is refused', '42501');
SELECT rls_test.succeeds($$SELECT public.submit_consultation_request(rls_test.mint('booking', ARRAY['5f000000-0000-0000-0000-000000000001', 'Bob', 'Gap', 'gap-b@example.com', NULL, NULL, 'gap-b-consult']), '5f000000-0000-0000-0000-000000000001', 'Bob', 'Gap', 'gap-b@example.com', NULL, NULL, 'gap-b-consult')$$,
    'client B can submit a consultation request through submit_consultation_request');
SELECT rls_test.succeeds($$INSERT INTO public.saved_resources (resource_id) VALUES ('7f000000-0000-0000-0000-000000000001')$$,
    'client B can save a published resource');
SELECT rls_test.affects($$DELETE FROM public.saved_resources WHERE resource_id = '7f000000-0000-0000-0000-000000000001'$$, 1,
    'client B removing a resource deletes only their own row');
SELECT rls_test.succeeds($$INSERT INTO public.saved_resources (resource_id) VALUES ('7f000000-0000-0000-0000-000000000001')$$,
    'client B can save the same resource again after removing it');
SELECT rls_test.fails($$INSERT INTO public.saved_resources (resource_id) VALUES ('7f000000-0000-0000-0000-000000000001')$$,
    'saving the same resource twice is rejected', '23505');
SELECT rls_test.affects($$UPDATE public.profiles SET last_name = 'Builder', organisation = 'B RTO' WHERE id = auth.uid()$$, 1,
    'client B can update their own last name and organisation');
SELECT rls_test.affects($$UPDATE public.profiles SET organisation = 'Hacked' WHERE id = '10000000-0000-0000-0000-00000000000a'$$, 0,
    'client B cannot update client A''s profile');
SELECT rls_test.affects($$DELETE FROM public.saved_resources WHERE user_id = '10000000-0000-0000-0000-00000000000a'$$, 0,
    'client B cannot remove client A''s saved resources');
SELECT rls_test.affects($$UPDATE public.enquiries SET status = 'resolved' WHERE subject = 'gap-b-contact'$$, 0,
    'client B cannot change the status of their own enquiry');
SELECT rls_test.equals($$SELECT count(*) || '|' || (SELECT count(*) FROM public.consultation_requests) || '|' ||
    (SELECT count(*) FROM public.saved_resources) FROM public.enquiries$$, '2|1|1',
    'client B sees exactly their own 2 enquiries, 1 consultation, 1 saved resource');

SELECT rls_test.act_as('client_a');
SELECT rls_test.equals($$SELECT count(*) FROM public.enquiries WHERE user_id = '10000000-0000-0000-0000-00000000000b'$$, '0',
    'client A cannot see client B''s enquiries');
SELECT rls_test.equals($$SELECT count(*) FROM public.saved_resources$$, '1',
    'client A still sees only their own saved resource');

SELECT rls_test.act_as('superuser');
SELECT rls_test.equals($$
    SELECT string_agg(source || '|' || user_id || '|' || first_name || '|' || email || '|' || status, ';' ORDER BY source)
    FROM public.enquiries WHERE user_id = '10000000-0000-0000-0000-00000000000b'
$$, 'contact_page|10000000-0000-0000-0000-00000000000b|Bob|gap-b@example.com|new;resource|10000000-0000-0000-0000-00000000000b|Bob|gap-b@example.com|new',
    'client B''s enquiries are linked to B; resource enquiry identity comes from B''s profile');
SELECT rls_test.equals($$
    SELECT user_id || '|' || status FROM public.consultation_requests WHERE message = 'gap-b-consult'
$$, '10000000-0000-0000-0000-00000000000b|pending', 'client B''s consultation is linked to B and pending');
SELECT rls_test.equals($$
    SELECT first_name || '|' || last_name || '|' || organisation || '|' || role FROM public.profiles
    WHERE id = '10000000-0000-0000-0000-00000000000b'
$$, 'Bob|Builder|B RTO|client', 'client B''s profile edit persisted; role unchanged');
SELECT rls_test.equals($$
    SELECT coalesce(organisation, 'null') FROM public.profiles WHERE id = '10000000-0000-0000-0000-00000000000a'
$$, 'null', 'client A''s profile is unchanged by client B');

-- ---------------------------------------------------------------------------
-- 5. Auth triggers: registration without email, email sync, account deletion
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('auth_admin');
SELECT rls_test.succeeds($$INSERT INTO auth.users (id, email) VALUES ('10000000-0000-0000-0000-0000000000f1', NULL)$$,
    'a user without an email (e.g. phone sign-up) can register');
SELECT rls_test.succeeds($$
    UPDATE auth.users SET raw_user_meta_data = '{"first_name":"Changed"}' WHERE id = '10000000-0000-0000-0000-0000000000f2'
$$, 'updating Auth user metadata succeeds');
SELECT rls_test.succeeds(format($$UPDATE auth.users SET email = %L WHERE id = '10000000-0000-0000-0000-0000000000f2'$$,
    repeat('m', 243) || '@example.com'), 'changing the Auth email to 255 characters succeeds');

SELECT rls_test.act_as('superuser');
SELECT rls_test.equals($$
    SELECT coalesce(email, 'null') || '|' || role FROM public.profiles WHERE id = '10000000-0000-0000-0000-0000000000f1'
$$, 'null|client', 'a user without an email gets a client profile with no email');
SELECT rls_test.equals($$SELECT first_name FROM public.profiles WHERE id = '10000000-0000-0000-0000-0000000000f2'$$, 'Mo',
    'later metadata changes do not overwrite the profile name (names are copied only at signup)');
SELECT rls_test.equals($$SELECT coalesce(email, 'null') FROM public.profiles WHERE id = '10000000-0000-0000-0000-0000000000f2'$$, 'null',
    'an Auth email over 254 characters is stored as no profile email, without failing');

SELECT rls_test.act_as('auth_admin');
SELECT rls_test.succeeds($$UPDATE auth.users SET email = 'gap-mover2@example.com' WHERE id = '10000000-0000-0000-0000-0000000000f2'$$,
    'changing the Auth email back to a normal address succeeds');
SELECT rls_test.act_as('superuser');
SELECT rls_test.equals($$
    SELECT string_agg(email, ',' ORDER BY email) FROM public.profiles
    WHERE id IN ('10000000-0000-0000-0000-0000000000f2', '10000000-0000-0000-0000-00000000000a')
$$, 'gap-a@example.com,gap-mover2@example.com', 'the email change updates only that user''s profile');

SELECT rls_test.act_as('phone');
SELECT rls_test.fails($$SELECT public.submit_resource_enquiry(rls_test.mint('resource_enquiry', ARRAY['gap-resource-one']), 'gap-resource-one')$$,
    'a user without an email cannot send a resource enquiry (no reply address), even with a valid token', '22023');

SELECT rls_test.act_as('leaver');
SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['Lee', 'Gap', 'gap-leaver@example.com', 'gap-leaver-contact', 'Bye']), 'Lee', 'Gap', 'gap-leaver@example.com', 'gap-leaver-contact', 'Bye');
SELECT public.submit_consultation_request(rls_test.mint('booking', ARRAY['5f000000-0000-0000-0000-000000000001', 'Lee', 'Gap', 'gap-leaver@example.com', NULL, NULL, 'gap-leaver-consult']), '5f000000-0000-0000-0000-000000000001', 'Lee', 'Gap', 'gap-leaver@example.com', NULL, NULL, 'gap-leaver-consult');
INSERT INTO public.saved_resources (resource_id) VALUES ('7f000000-0000-0000-0000-000000000002');

SELECT rls_test.act_as('auth_admin');
SELECT rls_test.succeeds($$DELETE FROM auth.users WHERE id = '10000000-0000-0000-0000-0000000000f3'$$,
    'deleting an account with an enquiry, consultation and saved resource succeeds');
SELECT rls_test.act_as('superuser');
SELECT rls_test.equals($$
    SELECT (SELECT count(*) FROM public.profiles WHERE id = '10000000-0000-0000-0000-0000000000f3') || '|' ||
           (SELECT count(*) FROM public.saved_resources WHERE user_id = '10000000-0000-0000-0000-0000000000f3') || '|' ||
           (SELECT count(*) FROM public.enquiries WHERE subject = 'gap-leaver-contact' AND user_id IS NULL) || '|' ||
           (SELECT count(*) FROM public.consultation_requests WHERE message = 'gap-leaver-consult' AND user_id IS NULL)
$$, '0|0|1|1', 'account deletion removes profile and saved resources, keeps enquiry and consultation unlinked');

-- ---------------------------------------------------------------------------
-- 6. Constraint boundaries
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('anon');
-- Through the RPC with VALID tokens, so the CHECK constraint is what refuses.
SELECT rls_test.fails(format($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY[%1$L, 'V', 'v@example.com', 's', 'm']), %1$L, 'V', 'v@example.com', 's', 'm')$$, repeat('f', 101)), 'enquiry: 101-character first name rejected', '23514');
SELECT rls_test.fails(format($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['V', %1$L, 'v@example.com', 's', 'm']), 'V', %1$L, 'v@example.com', 's', 'm')$$, repeat('l', 101)), 'enquiry: 101-character last name rejected', '23514');
SELECT rls_test.succeeds(format($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['V', 'V', %1$L, 's', 'm']), 'V', 'V', %1$L, 's', 'm')$$, repeat('e', 242) || '@example.com'), 'enquiry: 254-character email accepted');
SELECT rls_test.fails(format($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['V', 'V', %1$L, 's', 'm']), 'V', 'V', %1$L, 's', 'm')$$, repeat('e', 243) || '@example.com'), 'enquiry: 255-character email rejected', '23514');
SELECT rls_test.fails($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['V', 'V', 'v@example.com', '  ', 'm']), 'V', 'V', 'v@example.com', '  ', 'm')$$, 'enquiry: blank subject rejected', '23514');
SELECT rls_test.fails($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['V', 'V', 'v@example.com', 's', '  ']), 'V', 'V', 'v@example.com', 's', '  ')$$, 'enquiry: blank message rejected', '23514');
SELECT rls_test.fails($$SELECT public.submit_contact_enquiry(rls_test.mint('contact', ARRAY['V', 'V', 'v@nodot', 's', 'm']), 'V', 'V', 'v@nodot', 's', 'm')$$, 'enquiry: email without a dot in the domain rejected', '23514');

SELECT rls_test.succeeds(format($$SELECT public.submit_consultation_request(rls_test.mint('booking', ARRAY['5f000000-0000-0000-0000-000000000001', 'V', 'V', 'v@example.com', %1$L, NULL, %2$L]), '5f000000-0000-0000-0000-000000000001', 'V', 'V', 'v@example.com', %1$L, NULL, %2$L)$$, repeat('1', 40), repeat('m', 5000)), 'consultation: 40-character phone and 5000-character message accepted');
SELECT rls_test.fails(format($$SELECT public.submit_consultation_request(rls_test.mint('booking', ARRAY['5f000000-0000-0000-0000-000000000001', 'V', 'V', 'v@example.com', NULL, NULL, %1$L]), '5f000000-0000-0000-0000-000000000001', 'V', 'V', 'v@example.com', NULL, NULL, %1$L)$$, repeat('m', 5001)), 'consultation: 5001-character message rejected', '23514');
SELECT rls_test.fails(format($$SELECT public.submit_consultation_request(rls_test.mint('booking', ARRAY['5f000000-0000-0000-0000-000000000001', 'V', %1$L, 'v@example.com', NULL, NULL, NULL]), '5f000000-0000-0000-0000-000000000001', 'V', %1$L, 'v@example.com', NULL, NULL, NULL)$$, repeat('l', 101)), 'consultation: 101-character last name rejected', '23514');
SELECT rls_test.succeeds($$SELECT public.submit_consultation_request(rls_test.mint('booking', ARRAY['5f000000-0000-0000-0000-000000000001', 'V', 'V', 'v@example.com', NULL, '2000-01-01', NULL]), '5f000000-0000-0000-0000-000000000001', 'V', 'V', 'v@example.com', NULL, '2000-01-01', NULL)$$, 'consultation: a past preferred date is accepted (known gap, see doc)');

SELECT rls_test.act_as('client_a');
SELECT rls_test.affects(format($$UPDATE public.profiles SET first_name = %L, organisation = %L WHERE id = auth.uid()$$,
    repeat('f', 100), repeat('o', 200)), 1, 'profile: 100-character first name and 200-character organisation accepted');
SELECT rls_test.fails(format($$UPDATE public.profiles SET organisation = %L WHERE id = auth.uid()$$, repeat('o', 201)),
    'profile: 201-character organisation rejected', '23514');
SELECT rls_test.fails(format($$UPDATE public.profiles SET last_name = %L WHERE id = auth.uid()$$, repeat('l', 101)),
    'profile: 101-character last name rejected', '23514');
SELECT rls_test.affects($$UPDATE public.profiles SET first_name = NULL, last_name = NULL WHERE id = auth.uid()$$, 1,
    'profile: names can be cleared to null (optional), just not blank');

SELECT rls_test.act_as('admin');
SELECT rls_test.fails($$UPDATE public.consultation_requests SET status = 'done' WHERE message = 'gap-b-consult'$$,
    'consultation: unknown status rejected', '23514');
SELECT rls_test.affects($$UPDATE public.consultation_requests SET status = 'cancelled' WHERE message = 'gap-b-consult'$$, 1,
    'consultation: admin can cancel');
SELECT rls_test.succeeds(format($$INSERT INTO public.services (title, slug, category) VALUES (%L, %L, %L)$$,
    repeat('t', 150), repeat('s', 160), repeat('c', 100)), 'service: 150-character title, 160-character slug, 100-character category accepted');
SELECT rls_test.fails(format($$INSERT INTO public.services (title, slug) VALUES (%L, 'gap-svc-151')$$, repeat('t', 151)),
    'service: 151-character title rejected', '23514');
SELECT rls_test.fails(format($$INSERT INTO public.services (title, slug) VALUES ('t', %L)$$, repeat('s', 161)),
    'service: 161-character slug rejected', '23514');
SELECT rls_test.fails(format($$INSERT INTO public.services (title, slug, category) VALUES ('t', 'gap-svc-cat', %L)$$, repeat('c', 101)),
    'service: 101-character category rejected', '23514');
SELECT rls_test.fails($$INSERT INTO public.services (title, slug) VALUES ('  ', 'gap-svc-blank')$$,
    'service: blank title rejected', '23514');
SELECT rls_test.fails($$INSERT INTO public.services (title, slug) VALUES ('Dup', 'gap-service')$$,
    'service: duplicate slug rejected', '23505');
SELECT rls_test.succeeds(format($$INSERT INTO public.resources (title, slug, category, resource_type) VALUES (%L, %L, %L, %L)$$,
    repeat('t', 200), repeat('s', 200), repeat('c', 100), repeat('r', 100)), 'resource: 200/200/100/100-character title, slug, category, type accepted');
SELECT rls_test.fails(format($$INSERT INTO public.resources (title, slug, category) VALUES (%L, 'gap-res-201', 'c')$$, repeat('t', 201)),
    'resource: 201-character title rejected', '23514');
SELECT rls_test.fails(format($$INSERT INTO public.resources (title, slug, category) VALUES ('t', %L, 'c')$$, repeat('s', 201)),
    'resource: 201-character slug rejected', '23514');
SELECT rls_test.fails($$INSERT INTO public.resources (title, slug, category) VALUES ('t', 'gap-res-nocat', '  ')$$,
    'resource: blank category rejected', '23514');
SELECT rls_test.fails(format($$INSERT INTO public.resources (title, slug, category, resource_type) VALUES ('t', 'gap-res-type', 'c', %L)$$, repeat('r', 101)),
    'resource: 101-character type rejected', '23514');

-- ---------------------------------------------------------------------------
-- 7. Widened grants: the triggers still protect the data (run last; the grant
--    changes are rolled back with everything else)
-- ---------------------------------------------------------------------------

SELECT rls_test.act_as('superuser');
GRANT INSERT ON public.enquiries, public.consultation_requests TO authenticated;
GRANT UPDATE ON public.profiles TO authenticated;

SELECT rls_test.act_as('client_a');
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message)
    VALUES ('contact-page', 'W', 'W', 'w@example.com', 'gap-widened-ungated', 'x')
$$, 'widened grant: the gate still refuses an ungated insert', '42501');
-- Worst case: a server-minted token plus a widened grant. The triggers must
-- still overwrite every privileged column.
SELECT rls_test.open_gate('contact', ARRAY['W', 'W', 'w@example.com', 'gap-widened-enq', 'x']);
SELECT rls_test.open_gate('resource_enquiry', ARRAY['gap-resource-one']);
SELECT rls_test.open_gate('booking', ARRAY[NULL, 'W', 'W', 'w@example.com', NULL, NULL, 'gap-widened-con']);
SELECT rls_test.succeeds($$
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message, status, created_at, user_id)
    VALUES ('contact-page', 'W', 'W', 'w@example.com', 'gap-widened-enq', 'x', 'resolved', '2000-01-01',
            '10000000-0000-0000-0000-00000000000b')
$$, 'widened grant: client enquiry naming client B, resolved and back-dated is accepted...');
SELECT rls_test.fails($$
    INSERT INTO public.enquiries (source, resource_slug, resource_title, subject, message)
    VALUES ('resource', 'gap-resource-one', 'Forged title', 'gap-widened-res', 'Forged message')
$$, 'widened grant: a resource enquiry with its own subject and message is still refused', '42501');
SELECT rls_test.succeeds($$
    INSERT INTO public.enquiries (source, resource_slug, resource_title)
    VALUES ('resource', 'gap-resource-one', 'Forged title')
$$, 'widened grant: client resource enquiry with a forged title is accepted...');
SELECT rls_test.succeeds($$
    INSERT INTO public.consultation_requests (first_name, last_name, email, message, status, created_at, user_id)
    VALUES ('W', 'W', 'w@example.com', 'gap-widened-con', 'completed', '2000-01-01', '10000000-0000-0000-0000-00000000000b')
$$, 'widened grant: client consultation naming client B, completed and back-dated is accepted...');
SELECT rls_test.reset_gates();
SELECT rls_test.fails($$UPDATE public.profiles SET id = '10000000-0000-0000-0000-0000000000ad' WHERE id = auth.uid()$$,
    'widened grant: a client still cannot change their profile id', '42501');
SELECT rls_test.affects($$UPDATE public.profiles SET organisation = 'W', updated_at = '2000-01-01' WHERE id = auth.uid()$$, 1,
    'widened grant: a client update that sends updated_at is accepted...');

SELECT rls_test.act_as('superuser');
SELECT rls_test.equals($$
    SELECT user_id || '|' || status || '|' || (created_at > '2020-01-01') FROM public.enquiries WHERE subject = 'gap-widened-enq'
$$, '10000000-0000-0000-0000-00000000000a|new|true', '...but stored as client A''s, status new, real time');
SELECT rls_test.equals($$SELECT string_agg(DISTINCT resource_title, ',') || '|' || count(*) FILTER (WHERE subject = 'gap-widened-res' OR message = 'Forged message') FROM public.enquiries WHERE resource_slug = 'gap-resource-one'$$, 'Gap Resource One|0',
    '...but the real resource title is stored, and no forged subject or message');
SELECT rls_test.equals($$
    SELECT user_id || '|' || status || '|' || (created_at > '2020-01-01') FROM public.consultation_requests WHERE message = 'gap-widened-con'
$$, '10000000-0000-0000-0000-00000000000a|pending|true', '...but stored as client A''s, pending, real time');
SELECT rls_test.equals($$
    SELECT (updated_at > '2020-01-01')::text FROM public.profiles WHERE id = '10000000-0000-0000-0000-00000000000a'
$$, 'true', '...but updated_at is set by the database');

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
        RAISE EXCEPTION 'Gap tests (% defaults): % passed, % FAILED', current_setting('rls_test.mode'), v_passed, v_failed;
    END IF;
    RAISE NOTICE 'Gap tests (% defaults): all % passed', current_setting('rls_test.mode'), v_passed;
END $$;

ROLLBACK;
