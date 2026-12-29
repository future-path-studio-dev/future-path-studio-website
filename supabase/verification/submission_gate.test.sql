-- Tests for supabase/migrations/20261229000000_submission_gate.sql (v2).
--
-- Run as a SUPERUSER on a DISPOSABLE database where the migrations have been
-- applied. Everything runs in one transaction that is rolled back. Prints
-- "PASS"/"FAIL" NOTICEs and raises at the end if anything failed. Never run
-- this against a shared or hosted project.
--
-- Note on transactions: in production every REST request is its own
-- transaction, so a consumed gate never carries over. This suite runs in ONE
-- transaction, so gate_test.reset() removes consumed gates between groups to
-- give each check a fresh-request state. Group 6 uses the shared transaction
-- on purpose: it is the "piggy-back in one transaction" attack.
-- Concurrent replay needs two sessions and is tested separately
-- (see docs/PUBLIC_SUBMISSION_SECURITY.md §7).

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA gate_test;
GRANT USAGE ON SCHEMA gate_test TO PUBLIC;
CREATE TABLE gate_test.actors (name TEXT PRIMARY KEY, id UUID NOT NULL);
GRANT SELECT ON gate_test.actors TO PUBLIC;
CREATE TABLE gate_test.tokens (name TEXT PRIMARY KEY, token TEXT NOT NULL);
GRANT SELECT ON gate_test.tokens TO PUBLIC;
SELECT set_config('gate_test.passed', '0', true), set_config('gate_test.failed', '0', true);

CREATE FUNCTION gate_test.record(ok BOOLEAN, label TEXT, detail TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF ok THEN
        PERFORM set_config('gate_test.passed', (current_setting('gate_test.passed')::int + 1)::text, true);
        RAISE NOTICE 'PASS  %', label;
    ELSE
        PERFORM set_config('gate_test.failed', (current_setting('gate_test.failed')::int + 1)::text, true);
        RAISE NOTICE 'FAIL  %  -- %', label, coalesce(detail, '');
    END IF;
END $$;

CREATE FUNCTION gate_test.act_as(who TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_id UUID;
BEGIN
    PERFORM set_config('role', 'none', true);
    PERFORM set_config('request.jwt.claims', '', true);
    IF who = 'superuser' THEN RETURN;
    ELSIF who IN ('anon', 'service_role') THEN
        PERFORM set_config('request.jwt.claims', json_build_object('role', who)::text, true);
        PERFORM set_config('role', who, true);
    ELSE
        SELECT a.id INTO STRICT v_id FROM gate_test.actors AS a WHERE a.name = who;
        PERFORM set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
        PERFORM set_config('role', 'authenticated', true);
    END IF;
END $$;

CREATE FUNCTION gate_test.succeeds(stmt TEXT, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_err TEXT;
BEGIN
    BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN v_err := SQLSTATE || ' ' || SQLERRM; END;
    PERFORM gate_test.record(v_err IS NULL, label, v_err);
END $$;

CREATE FUNCTION gate_test.fails(stmt TEXT, label TEXT, expected_state TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_state TEXT; v_msg TEXT;
BEGIN
    BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN v_state := SQLSTATE; v_msg := SQLERRM; END;
    IF v_state IS NULL THEN
        PERFORM gate_test.record(false, label, 'statement succeeded but should have failed');
    ELSIF v_state <> expected_state THEN
        PERFORM gate_test.record(false, label, format('expected %s, got %s %s', expected_state, v_state, v_msg));
    ELSE
        PERFORM gate_test.record(true, label || ' [' || v_state || ']');
    END IF;
END $$;

CREATE FUNCTION gate_test.equals(query TEXT, expected TEXT, label TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_value TEXT; v_err TEXT;
BEGIN
    BEGIN EXECUTE query INTO v_value; EXCEPTION WHEN OTHERS THEN v_err := SQLSTATE || ' ' || SQLERRM; END;
    PERFORM gate_test.record(v_err IS NULL AND v_value IS NOT DISTINCT FROM expected, label,
        coalesce(v_err, format('expected %s, got %s', expected, coalesce(v_value, 'null'))));
END $$;

-- Mints a v2 token exactly as features/submissions/gateToken.ts does
-- (cross-checked by the integration test against the TypeScript code).
CREATE FUNCTION gate_test.mint(p_action TEXT, p_subject TEXT, p_payload TEXT[],
    p_ttl INT DEFAULT 60, p_kid TEXT DEFAULT 'test1', p_key BYTEA DEFAULT NULL, p_nonce UUID DEFAULT NULL)
RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v_key BYTEA; v_exp TEXT; v_nonce TEXT;
BEGIN
    v_key := coalesce(p_key, (SELECT secret FROM private.submission_gate_keys WHERE key_id = 'test1'));
    v_exp := (floor(extract(epoch FROM now()))::bigint + p_ttl)::text;
    v_nonce := coalesce(p_nonce, gen_random_uuid())::text;
    RETURN format('v2.%s.%s.%s.%s.%s', p_kid, p_action, v_exp, v_nonce,
        encode(extensions.hmac(convert_to(concat_ws('|', 'v2', p_kid, p_action, v_exp, v_nonce, p_subject,
            private.submission_payload_digest(p_payload)), 'UTF8'), v_key, 'sha256'), 'hex'));
END $$;

CREATE FUNCTION gate_test.tok(p_name TEXT) RETURNS TEXT LANGUAGE sql AS $$
    SELECT token FROM gate_test.tokens WHERE name = p_name
$$;

CREATE FUNCTION gate_test.reset() RETURNS VOID LANGUAGE sql AS $$
    DELETE FROM private.submission_gate_uses
$$;

-- ---------------------------------------------------------------------------
-- Fixtures (superuser). Synthetic data only.
-- ---------------------------------------------------------------------------
INSERT INTO private.submission_gate_keys (key_id, secret) VALUES ('test1', extensions.gen_random_bytes(32)), ('old1', extensions.gen_random_bytes(32));
UPDATE private.submission_gate_keys SET active = FALSE WHERE key_id = 'old1';

INSERT INTO public.services (id, title, slug, is_published) VALUES
    ('00000000-0000-4000-8000-0000000000c1', 'Gate Service', 'gate-service', TRUE),
    ('00000000-0000-4000-8000-0000000000c2', 'Draft Service', 'gate-draft', FALSE);
INSERT INTO public.resources (title, slug, category, is_published) VALUES ('Gate Resource', 'gate-resource', 'guides', TRUE);

SET LOCAL ROLE supabase_auth_admin;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-0000000000a1', 'gate-client@example.test', '{"first_name":"Gina","last_name":"Gate"}'),
    ('00000000-0000-0000-0000-0000000000a3', 'gate-client2@example.test', '{"first_name":"Bo","last_name":"Gate"}'),
    ('00000000-0000-0000-0000-0000000000a2', 'gate-admin@example.test', '{"first_name":"Ada","last_name":"Gate"}');
RESET ROLE;
UPDATE public.profiles SET role = 'admin' WHERE id = '00000000-0000-0000-0000-0000000000a2';
INSERT INTO gate_test.actors VALUES ('client', '00000000-0000-0000-0000-0000000000a1'),
    ('client2', '00000000-0000-0000-0000-0000000000a3'), ('admin', '00000000-0000-0000-0000-0000000000a2');

-- Payloads, in RPC order.
CREATE FUNCTION gate_test.contact(p TEXT) RETURNS TEXT[] LANGUAGE sql AS $$
    SELECT ARRAY['Gate', 'Anon', 'anon@example.test', p, 'Gate message']
$$;
CREATE FUNCTION gate_test.booking(p_service UUID, p_email TEXT) RETURNS TEXT[] LANGUAGE sql AS $$
    SELECT ARRAY[p_service::text, 'Gate', 'Book', p_email, NULL, to_char(current_date + 7, 'YYYY-MM-DD'), NULL]
$$;

INSERT INTO gate_test.tokens (name, token) VALUES
    ('contact1',        gate_test.mint('contact', 'anon', gate_test.contact('Gate subject'))),
    ('contact_retry',   gate_test.mint('contact', 'anon', gate_test.contact('Retry subject'))),
    ('contact_check',   gate_test.mint('contact', 'anon', ARRAY['Gate', 'Anon', 'anon@example.test', 'Long', repeat('x', 5001)])),
    ('contact_client',  gate_test.mint('contact', '00000000-0000-0000-0000-0000000000a1', ARRAY['Gina','Gate','x@example.test','Client subject','Client message'])),
    ('contact_anon_for_client', gate_test.mint('contact', 'anon', ARRAY['Gina','Gate','x@example.test','Swap subject','M'])),
    ('booking1',        gate_test.mint('booking', 'anon', gate_test.booking('00000000-0000-4000-8000-0000000000c1', 'book@example.test'))),
    ('booking_bad_service', gate_test.mint('booking', 'anon', gate_test.booking('00000000-0000-4000-8000-0000000000aa', 'book@example.test'))),
    ('booking_draft',   gate_test.mint('booking', 'anon', gate_test.booking('00000000-0000-4000-8000-0000000000c2', 'book@example.test'))),
    ('booking_null_service', gate_test.mint('booking', 'anon', ARRAY[NULL, 'Gate', 'NoService', 'nosvc@example.test', NULL, to_char(current_date + 7, 'YYYY-MM-DD'), NULL])),
    ('resource1',       gate_test.mint('resource_enquiry', '00000000-0000-0000-0000-0000000000a1', ARRAY['gate-resource'])),
    ('resource_c2',     gate_test.mint('resource_enquiry', '00000000-0000-0000-0000-0000000000a1', ARRAY['gate-resource'])),
    ('resource_msg',    gate_test.mint('resource_enquiry', '00000000-0000-0000-0000-0000000000a1', ARRAY['gate-resource'])),
    ('resource_subj',   gate_test.mint('resource_enquiry', '00000000-0000-0000-0000-0000000000a1', ARRAY['gate-resource'])),
    ('resource_both',   gate_test.mint('resource_enquiry', '00000000-0000-0000-0000-0000000000a1', ARRAY['gate-resource'])),
    ('resource_blank',  gate_test.mint('resource_enquiry', '00000000-0000-0000-0000-0000000000a1', ARRAY['gate-resource'])),
    ('resource_anon',   gate_test.mint('resource_enquiry', 'anon', ARRAY['gate-resource'])),
    ('expired',         gate_test.mint('contact', 'anon', gate_test.contact('S'), -5)),
    ('too_long',        gate_test.mint('contact', 'anon', gate_test.contact('S'), 600)),
    ('wrong_key',       gate_test.mint('contact', 'anon', gate_test.contact('S'), 60, 'test1', extensions.gen_random_bytes(32))),
    ('unknown_kid',     gate_test.mint('contact', 'anon', gate_test.contact('S'), 60, 'nokey')),
    ('inactive_kid',    gate_test.mint('contact', 'anon', gate_test.contact('S'), 60, 'old1', (SELECT secret FROM private.submission_gate_keys WHERE key_id = 'old1'))),
    ('booking_as_contact', gate_test.mint('booking', 'anon', gate_test.contact('S'))),
    ('boundary',        gate_test.mint('contact', 'anon', ARRAY['Gate|X', 'Anon', 'anon@example.test', 'Gate subject', 'Gate message'])),
    ('piggy',           gate_test.mint('contact', 'anon', gate_test.contact('Piggy subject'))),
    ('direct_values',   gate_test.mint('contact', 'anon', gate_test.contact('Signed subject')));
-- A token whose last MAC character is flipped.
INSERT INTO gate_test.tokens SELECT 'bad_mac', left(token, -1) || CASE WHEN right(token, 1) = '0' THEN '1' ELSE '0' END FROM gate_test.tokens WHERE name = 'contact1';
-- A v1 token (old format) and a token with an uppercase MAC.
INSERT INTO gate_test.tokens SELECT 'v1_format', 'v1' || substr(token, 3) FROM gate_test.tokens WHERE name = 'contact1';
INSERT INTO gate_test.tokens SELECT 'upper_mac', left(token, -64) || upper(right(token, 64)) FROM gate_test.tokens WHERE name = 'contact1';

-- ---------------------------------------------------------------------------
-- 1. Privileges, ownership, search paths
-- ---------------------------------------------------------------------------
SELECT gate_test.equals($$
    SELECT string_agg(r || ':' || t || ':' || p, ',' ORDER BY r, t, p)
    FROM unnest(ARRAY['anon','authenticated','service_role']) r,
         unnest(ARRAY['private.submission_gate_keys','private.submission_gate_uses']) t,
         unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
    WHERE has_table_privilege(r, t, p)
$$, NULL, 'anon, authenticated and service_role hold no privilege on the key and nonce tables');

SELECT gate_test.equals($$
    SELECT string_agg(p.oid::regprocedure::text || '=' || coalesce((SELECT string_agg(r, '+' ORDER BY r) FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r, p.oid, 'EXECUTE')), '-')
                      || CASE WHEN coalesce(p.proacl::text, '') ~ '(^|[{,])=X' THEN '+PUBLIC' ELSE '' END, ', ' ORDER BY p.oid::regprocedure::text)
    FROM pg_proc p WHERE p.pronamespace = 'private'::regnamespace OR p.proname LIKE 'submit\_%'
$$, 'private.claim_submission_gate(text,uuid,text[])=anon+authenticated, private.consume_submission_gate(text,text,text[])=anon+authenticated, '
    || 'private.create_submission_gate_key(text)=-, private.submission_payload_digest(text[])=-, '
    || 'submit_consultation_request(text,uuid,text,text,text,text,date,text)=anon+authenticated, '
    || 'submit_contact_enquiry(text,text,text,text,text,text)=anon+authenticated, submit_resource_enquiry(text,text)=authenticated',
    'EXECUTE: exactly the intended roles, no PUBLIC grant (explicit revokes beat hosted default privileges)');

SELECT gate_test.equals($$
    SELECT string_agg(proname || ':' || CASE WHEN prosecdef THEN 'definer' ELSE 'invoker' END || ':' || pg_get_userbyid(proowner) || ':' || coalesce(array_to_string(proconfig, ';'), 'NO SEARCH PATH'), ', ' ORDER BY proname)
    FROM pg_proc WHERE pronamespace = 'private'::regnamespace OR proname LIKE 'submit\_%'
$$, 'claim_submission_gate:definer:postgres:search_path="", consume_submission_gate:definer:postgres:search_path="", create_submission_gate_key:invoker:postgres:search_path="", '
    || 'submission_payload_digest:invoker:postgres:search_path="", submit_consultation_request:invoker:postgres:search_path="", submit_contact_enquiry:invoker:postgres:search_path="", submit_resource_enquiry:invoker:postgres:search_path=""',
    'only consume/claim are SECURITY DEFINER; all owned by postgres with an empty search_path');

SELECT gate_test.act_as('anon');
SELECT gate_test.fails($$SELECT count(*) FROM private.submission_gate_keys$$, 'anon cannot read gate keys', '42501');
SELECT gate_test.fails($$SELECT private.create_submission_gate_key('evil')$$, 'anon cannot create a gate key', '42501');
SELECT gate_test.fails($$SELECT private.submission_payload_digest(ARRAY['x'])$$, 'anon cannot call the digest helper directly', '42501');
SELECT gate_test.act_as('client');
SELECT gate_test.fails($$SELECT count(*) FROM private.submission_gate_uses$$, 'client cannot read consumed gates', '42501');
SELECT gate_test.fails($$INSERT INTO private.submission_gate_uses (nonce, action, subject, payload_digest, expires_at) VALUES (gen_random_uuid(), 'contact', 'anon', repeat('0', 64), now() + interval '1 minute')$$,
    'client cannot forge a consumed gate', '42501');
SELECT gate_test.act_as('service_role');
SELECT gate_test.fails($$SELECT count(*) FROM private.submission_gate_keys$$, 'service_role cannot read gate keys either', '42501');

-- ---------------------------------------------------------------------------
-- 2. Direct inserts (the REST / GraphQL write path) are refused
-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('anon');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message) VALUES ('contact_page','A','B','a@example.test','S','M')$$,
    'anon: direct contact insert refused', '42501');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message) SELECT 'contact_page','A','B','a@example.test','S','M' FROM generate_series(1, 500)$$,
    'anon: direct bulk contact insert (500 rows) refused', '42501');
SELECT gate_test.fails($$INSERT INTO public.consultation_requests (service_id, first_name, last_name, email, preferred_date) VALUES ('00000000-0000-4000-8000-0000000000c1','A','B','a@example.test',current_date + 7)$$,
    'anon: direct booking insert refused', '42501');
SELECT gate_test.act_as('client');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message) VALUES ('contact_page','A','B','a@example.test','S','M')$$,
    'client: direct contact insert refused', '42501');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, resource_slug) VALUES ('resource','gate-resource')$$,
    'client: direct resource enquiry refused', '42501');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, resource_slug) SELECT 'resource','gate-resource' FROM generate_series(1, 100)$$,
    'client: direct bulk resource enquiries (100 rows) refused', '42501');
SELECT gate_test.fails($$INSERT INTO public.consultation_requests (service_id, first_name, last_name, email, preferred_date) VALUES ('00000000-0000-4000-8000-0000000000c1','A','B','a@example.test',current_date + 7)$$,
    'client: direct booking insert refused', '42501');

-- ---------------------------------------------------------------------------
-- 3. Invalid tokens are refused with one generic error
-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('anon');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'Gate','Anon','anon@example.test','S','Gate message')$$, gate_test.tok(n)), 'anon: ' || l || ' refused', '42501')
FROM (VALUES ('expired','expired token'), ('too_long','token valid for more than 120 s'), ('wrong_key','token signed with another key'),
             ('unknown_kid','unknown key id'), ('inactive_kid','token signed with an inactive (rotated-out) key'),
             ('booking_as_contact','token minted for another action'), ('bad_mac','token with an altered signature'),
             ('v1_format','token in the old v1 format'), ('upper_mac','token with a non-canonical (uppercase) signature')) AS v(n, l);
SELECT gate_test.fails($$SELECT public.submit_contact_enquiry('v2.test1.contact.9999999999.not-a-uuid.00','A','B','a@example.test','S','M')$$, 'anon: malformed token refused', '42501');
SELECT gate_test.fails($$SELECT public.submit_contact_enquiry(NULL,'A','B','a@example.test','S','M')$$, 'anon: missing token refused', '42501');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'A','B','a@example.test','S','M')$$, repeat('v', 201)), 'anon: oversized token refused', '42501');
SELECT gate_test.act_as('superuser');
SELECT gate_test.equals($$SELECT count(*)::text FROM private.submission_gate_uses$$, '0', 'refused tokens consumed nothing');

-- ---------------------------------------------------------------------------
-- 4. Binding: payload and identity
-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('anon');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'Gate','Anon','anon@example.test','Tampered subject','Gate message')$$, gate_test.tok('contact1')),
    'payload tampering: changed subject refused', '42501');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'Gate','Anon','other@example.test','Gate subject','Gate message')$$, gate_test.tok('contact1')),
    'payload tampering: changed email refused', '42501');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'Gate','X|Anon','anon@example.test','Gate subject','Gate message')$$, gate_test.tok('boundary')),
    'payload tampering: shifted field boundary with the same concatenation (Gate|X + Anon vs Gate + X|Anon) refused', '42501');
SELECT gate_test.fails(format($$SELECT public.submit_consultation_request(%L,'00000000-0000-4000-8000-0000000000c1','Gate','Book','book@example.test',NULL,current_date + 8,NULL)$$, gate_test.tok('booking1')),
    'payload tampering: changed booking date refused', '42501');
SELECT gate_test.fails(format($$SELECT public.submit_consultation_request(%L,'00000000-0000-4000-8000-0000000000c1','Gate','Book','book@example.test','',current_date + 7,NULL)$$, gate_test.tok('booking1')),
    'payload tampering: NULL phone replaced by an empty string refused', '42501');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'Gina','Gate','x@example.test','Client subject','Client message')$$, gate_test.tok('contact_client')),
    'identity: a token minted for a signed-in client is refused for anon', '42501');
SELECT gate_test.act_as('client');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'Gina','Gate','x@example.test','Swap subject','M')$$, gate_test.tok('contact_anon_for_client')),
    'identity: an anon token is refused for a signed-in client', '42501');
SELECT gate_test.act_as('client2');
SELECT gate_test.fails(format($$SELECT public.submit_resource_enquiry(%L,'gate-resource')$$, gate_test.tok('resource1')),
    'identity: client A''s token is refused for client B', '42501');
SELECT gate_test.act_as('superuser');
SELECT gate_test.equals($$SELECT count(*)::text FROM private.submission_gate_uses$$, '0', 'binding failures consumed nothing');

-- ---------------------------------------------------------------------------
-- 5. Valid tokens: one row each; identity, status and time from the database
-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('anon');
SELECT gate_test.succeeds(format($$SELECT public.submit_contact_enquiry(%L,'Gate','Anon','anon@example.test','Gate subject','Gate message')$$, gate_test.tok('contact1')),
    'anon: contact enquiry through the RPC with a valid token');
SELECT gate_test.act_as('superuser');
SELECT gate_test.equals($$SELECT count(*)::text FROM private.submission_gate_uses WHERE claimed_row IS NOT NULL$$, '1', 'the consumed gate records the row it authorised');
SELECT gate_test.reset();
SELECT gate_test.act_as('anon');
SELECT gate_test.succeeds(format($$SELECT public.submit_contact_enquiry(%L,'Gate','Anon','anon@example.test','Retry subject','Gate message')$$, gate_test.tok('contact_retry')),
    'anon: second contact enquiry with its own token');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'Gate','Anon','anon@example.test','Retry subject','Gate message')$$, gate_test.tok('contact_retry')),
    'replay: the same token cannot be used twice', '42501');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();

SELECT gate_test.act_as('anon');
SELECT gate_test.succeeds(format($$SELECT public.submit_consultation_request(%L,'00000000-0000-4000-8000-0000000000c1','Gate','Book','book@example.test',NULL,current_date + 7,NULL)$$, gate_test.tok('booking1')),
    'anon: booking through the RPC with a valid token');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();
SELECT gate_test.act_as('anon');
SELECT gate_test.fails(format($$SELECT public.submit_consultation_request(%L,'00000000-0000-4000-8000-0000000000aa','Gate','Book','book@example.test',NULL,current_date + 7,NULL)$$, gate_test.tok('booking_bad_service')),
    'booking for an unknown service still refused by the trigger', '22023');
SELECT gate_test.fails(format($$SELECT public.submit_consultation_request(%L,'00000000-0000-4000-8000-0000000000c2','Gate','Book','book@example.test',NULL,current_date + 7,NULL)$$, gate_test.tok('booking_draft')),
    'booking for an unpublished service still refused', '22023');
SELECT gate_test.fails(format($$SELECT public.submit_consultation_request(%L,NULL,'Gate','NoService','nosvc@example.test',NULL,current_date + 7,NULL)$$, gate_test.tok('booking_null_service')),
    'booking without a service refused by the RPC (closes the service-less booking path)', '22023');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'Gate','Anon','anon@example.test','Long',%L)$$, gate_test.tok('contact_check'), repeat('x', 5001)),
    'CHECK constraints still apply through the RPC', '23514');
SELECT gate_test.act_as('superuser');
SELECT gate_test.equals($$SELECT count(*)::text FROM private.submission_gate_uses$$, '0',
    'rollback: a failed insert un-consumes its token (consumption and insert are atomic)');
SELECT gate_test.act_as('anon');
SELECT gate_test.fails(format($$SELECT public.submit_resource_enquiry(%L,'gate-resource')$$, gate_test.tok('resource_anon')),
    'anon cannot execute the resource enquiry RPC', '42501');

SELECT gate_test.act_as('client');
SELECT gate_test.succeeds(format($$SELECT public.submit_resource_enquiry(%L,'gate-resource')$$, gate_test.tok('resource1')),
    'client: resource enquiry through the RPC with a valid token');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();
SELECT gate_test.act_as('client');
SELECT gate_test.succeeds(format($$SELECT public.submit_contact_enquiry(%L,'Gina','Gate','x@example.test','Client subject','Client message')$$, gate_test.tok('contact_client')),
    'client: contact enquiry through the RPC with a valid token');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();

-- ---------------------------------------------------------------------------
-- 6. One token = one row with the signed values, whatever the entry point
--    (piggy-back attempts inside the transaction that consumed a gate)
-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('anon');
SELECT gate_test.succeeds(format($$SELECT public.submit_contact_enquiry(%L,'Gate','Anon','anon@example.test','Piggy subject','Gate message')$$, gate_test.tok('piggy')),
    'piggy-back: legitimate RPC call consumes a gate');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message) VALUES ('contact_page','Gate','Anon','anon@example.test','Piggy subject','Gate message')$$,
    'piggy-back: a direct insert in the same transaction is refused (gate already used by a row)', '42501');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message) SELECT 'contact_page','A','B','a@example.test','S','M' FROM generate_series(1, 50)$$,
    'piggy-back: a bulk insert in the same transaction is refused', '42501');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();

SELECT gate_test.act_as('anon');
SELECT gate_test.succeeds(format($$SELECT private.consume_submission_gate(%L, 'contact', %L)$$, gate_test.tok('direct_values'), gate_test.contact('Signed subject')),
    'consume called directly with the signed payload');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message) VALUES ('contact_page','Gate','Anon','anon@example.test','Other subject','Gate message')$$,
    'a direct insert with values other than the signed ones is refused', '42501');
SELECT gate_test.fails($$INSERT INTO public.consultation_requests (service_id, first_name, last_name, email, preferred_date) VALUES ('00000000-0000-4000-8000-0000000000c1','Gate','Anon','anon@example.test',current_date + 7)$$,
    'a contact gate does not open the booking table', '42501');
SELECT gate_test.succeeds($$INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message) VALUES ('contact_page','Gate','Anon','anon@example.test','Signed subject','Gate message')$$,
    'the signed values, inserted once, are accepted (same as the RPC)');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message) VALUES ('contact_page','Gate','Anon','anon@example.test','Signed subject','Gate message')$$,
    '...but not a second time', '42501');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();

SELECT gate_test.act_as('client');
SELECT gate_test.succeeds(format($$SELECT private.consume_submission_gate(%L, 'resource_enquiry', ARRAY['gate-resource'])$$, gate_test.tok('resource_c2')),
    'client consumes a resource gate');
SELECT gate_test.act_as('client2');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, resource_slug) VALUES ('resource','gate-resource')$$,
    'another identity in the same transaction cannot use that gate', '42501');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();

-- Resource enquiry text is fixed by the contract (slug only): a consumed,
-- valid resource gate must not let the caller add its own subject or message.
SELECT gate_test.act_as('client');
SELECT gate_test.succeeds(format($$SELECT private.consume_submission_gate(%L, 'resource_enquiry', ARRAY['gate-resource'])$$, gate_test.tok('resource_msg')), 'client consumes a resource gate (custom message attempt)');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, resource_slug, message) VALUES ('resource','gate-resource','Injected custom message')$$,
    'resource enquiry with a custom message refused, even with a consumed gate', '42501');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();
SELECT gate_test.act_as('client');
SELECT gate_test.succeeds(format($$SELECT private.consume_submission_gate(%L, 'resource_enquiry', ARRAY['gate-resource'])$$, gate_test.tok('resource_subj')), 'client consumes a resource gate (custom subject attempt)');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, resource_slug, subject) VALUES ('resource','gate-resource','Injected subject')$$,
    'resource enquiry with a custom subject refused, even with a consumed gate', '42501');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();
SELECT gate_test.act_as('client');
SELECT gate_test.succeeds(format($$SELECT private.consume_submission_gate(%L, 'resource_enquiry', ARRAY['gate-resource'])$$, gate_test.tok('resource_both')), 'client consumes a resource gate (default-looking subject, custom message)');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, resource_slug, subject, message) VALUES ('resource','gate-resource','Resource enquiry: Gate Resource','Sent with the button. Visit evil.example')$$,
    'resource enquiry with the default subject but altered message refused', '42501');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();
SELECT gate_test.act_as('client');
SELECT gate_test.succeeds(format($$SELECT private.consume_submission_gate(%L, 'resource_enquiry', ARRAY['gate-resource'])$$, gate_test.tok('resource_blank')), 'client consumes a resource gate (blank text)');
SELECT gate_test.succeeds($$INSERT INTO public.enquiries (source, resource_slug, subject, message) VALUES ('resource','gate-resource','  ','')$$,
    'blank subject and message are replaced by the database defaults and accepted once');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();

-- ---------------------------------------------------------------------------
-- 7. Stored rows: identity and status from the database, refused rows absent
-- ---------------------------------------------------------------------------
SELECT gate_test.equals($$SELECT source || '|' || status || '|' || coalesce(user_id::text, 'null') FROM public.enquiries WHERE subject = 'Gate subject'$$,
    'contact_page|new|null', 'anon enquiry stored as contact_page, status new, no owner');
SELECT gate_test.equals($$SELECT coalesce(user_id::text, 'null') || '|' || status FROM public.enquiries WHERE subject = 'Client subject'$$,
    '00000000-0000-0000-0000-0000000000a1|new', 'client enquiry owned by the client (from auth.uid(), not a parameter)');
SELECT gate_test.equals($$SELECT user_id || '|' || resource_title || '|' || email FROM public.enquiries WHERE source = 'resource'$$,
    '00000000-0000-0000-0000-0000000000a1|Gate Resource|gate-client@example.test', 'resource enquiry: owner, title and email filled by the trigger');
SELECT gate_test.equals($$SELECT string_agg(DISTINCT subject || '|' || message, ',') || '|' || count(*) FROM public.enquiries WHERE source = 'resource'$$,
    'Resource enquiry: Gate Resource|Sent with the "Enquire About This Resource" button. No message was added.|2',
    'resource enquiries carry only the database-derived subject and message (RPC + blank-text rows)');
SELECT gate_test.equals($$SELECT count(*)::text FROM public.enquiries WHERE message LIKE '%Injected%' OR subject = 'Injected subject' OR message LIKE '%evil.example%'$$,
    '0', 'no custom resource-enquiry text was stored');
SELECT gate_test.equals($$SELECT status || '|' || coalesce(user_id::text, 'null') FROM public.consultation_requests WHERE email = 'book@example.test'$$,
    'pending|null', 'anon booking stored as pending with no owner');
SELECT gate_test.equals($$SELECT count(*)::text FROM public.enquiries WHERE first_name IN ('A', 'Gate|X') OR last_name = 'X|Anon' OR subject IN ('Tampered subject', 'Other subject', 'Swap subject')$$,
    '0', 'no row from any refused attempt was stored');
SELECT gate_test.equals($$SELECT string_agg(subject || '=' || n, ',' ORDER BY subject) FROM (SELECT subject, count(*) n FROM public.enquiries WHERE subject IN ('Piggy subject', 'Signed subject') GROUP BY subject) s$$,
    'Piggy subject=1,Signed subject=1', 'exactly one row per piggy-back token');

-- ---------------------------------------------------------------------------
-- 8. Reads and admin updates are unchanged
-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('client');
SELECT gate_test.equals($$SELECT count(*)::text FROM public.enquiries$$, '3', 'client reads only their own three enquiries (contact + two resource enquiries)');
SELECT gate_test.act_as('anon');
SELECT gate_test.fails($$SELECT count(*) FROM public.enquiries$$, 'anon still cannot read enquiries', '42501');
SELECT gate_test.act_as('admin');
SELECT gate_test.equals($$SELECT count(*)::text FROM public.enquiries$$, '7', 'admin reads all enquiries');
SELECT gate_test.succeeds($$UPDATE public.consultation_requests SET status = 'confirmed' WHERE email = 'book@example.test'$$, 'admin can still update a booking status');
SELECT gate_test.act_as('client');
SELECT gate_test.equals($$WITH u AS (UPDATE public.enquiries SET status = 'resolved' RETURNING 1) SELECT count(*)::text FROM u$$, '0', 'client still cannot update a status');

-- ---------------------------------------------------------------------------
-- 9. Key provisioning and rotation
-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('superuser');
SELECT gate_test.equals($$SELECT CASE WHEN private.create_submission_gate_key('test2') ~ '^[0-9a-f]{64}$' THEN 'hex64' END$$, 'hex64',
    'create_submission_gate_key returns a 32-byte key once');
SELECT gate_test.equals($$SELECT count(*)::text FROM private.submission_gate_keys WHERE active AND key_id IN ('test1', 'test2')$$, '2', 'two active keys during rotation');
INSERT INTO gate_test.tokens VALUES ('rotated', gate_test.mint('contact', 'anon', gate_test.contact('Rotated subject'), 60, 'test2', (SELECT secret FROM private.submission_gate_keys WHERE key_id = 'test2')));
UPDATE private.submission_gate_keys SET active = FALSE WHERE key_id = 'test1';
INSERT INTO gate_test.tokens VALUES ('after_rotation_old', gate_test.mint('contact', 'anon', gate_test.contact('Old subject'), 60, 'test1', (SELECT secret FROM private.submission_gate_keys WHERE key_id = 'test1')));
SELECT gate_test.act_as('anon');
SELECT gate_test.succeeds(format($$SELECT public.submit_contact_enquiry(%L,'Gate','Anon','anon@example.test','Rotated subject','Gate message')$$, gate_test.tok('rotated')),
    'rotation: a token signed with the new key works');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'Gate','Anon','anon@example.test','Old subject','Gate message')$$, gate_test.tok('after_rotation_old')),
    'rotation: the deactivated key is refused', '42501');

-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('superuser');
DO $$
DECLARE v_passed INT := current_setting('gate_test.passed')::int; v_failed INT := current_setting('gate_test.failed')::int;
BEGIN
    IF v_failed > 0 THEN RAISE EXCEPTION 'Submission gate tests: % passed, % FAILED', v_passed, v_failed; END IF;
    RAISE NOTICE 'Submission gate tests: all % passed', v_passed;
END $$;
ROLLBACK;
