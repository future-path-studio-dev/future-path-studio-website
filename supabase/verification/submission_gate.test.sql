-- Tests for the PROPOSED submission gate
-- (supabase/proposals/20261229000000_submission_gate_objects.sql and
--  20261229000001_submission_gate_enforce.sql).
--
-- Run as a SUPERUSER on a DISPOSABLE database where the initial schema and
-- both proposal files have been applied. Everything runs in one transaction
-- that is rolled back. Prints "PASS"/"FAIL" NOTICEs and raises at the end if
-- anything failed. Never run this against a shared or hosted project.
--
-- Note on transactions: in production every REST request is its own
-- transaction, so a consumed gate never carries over. This suite runs in ONE
-- transaction, so gate_test.reset() deletes consumed gates between groups to
-- give every check a clean "fresh request" state.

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
    ELSIF who = 'anon' THEN
        PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
        PERFORM set_config('role', 'anon', true);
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

-- Mints a token exactly as features/submissions/gateToken.ts does.
CREATE FUNCTION gate_test.mint(p_action TEXT, p_ttl INT DEFAULT 60, p_kid TEXT DEFAULT 'test1', p_key BYTEA DEFAULT NULL)
RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v_key BYTEA; v_payload TEXT;
BEGIN
    v_key := coalesce(p_key, (SELECT secret FROM private.submission_gate_keys WHERE key_id = 'test1'));
    v_payload := format('v1.%s.%s.%s.%s', p_kid, p_action,
        floor(extract(epoch FROM now()))::bigint + p_ttl, gen_random_uuid());
    RETURN v_payload || '.' || encode(extensions.hmac(convert_to(v_payload, 'UTF8'), v_key, 'sha256'), 'hex');
END $$;

-- Pre-minted tokens are stored so the API roles (which cannot read the key)
-- can use them.
CREATE FUNCTION gate_test.tok(p_name TEXT) RETURNS TEXT LANGUAGE sql AS $$
    SELECT token FROM gate_test.tokens WHERE name = p_name
$$;

CREATE FUNCTION gate_test.reset() RETURNS VOID LANGUAGE sql AS $$
    DELETE FROM private.submission_gate_uses
$$;

-- ---------------------------------------------------------------------------
-- Fixtures (superuser)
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
    ('00000000-0000-0000-0000-0000000000a2', 'gate-admin@example.test', '{"first_name":"Ada","last_name":"Gate"}');
RESET ROLE;
UPDATE public.profiles SET role = 'admin' WHERE id = '00000000-0000-0000-0000-0000000000a2';
INSERT INTO gate_test.actors VALUES ('client', '00000000-0000-0000-0000-0000000000a1'), ('admin', '00000000-0000-0000-0000-0000000000a2');

INSERT INTO gate_test.tokens (name, token) VALUES
    ('contact1', gate_test.mint('contact')),
    ('contact2', gate_test.mint('contact')),
    ('contact_client', gate_test.mint('contact')),
    ('booking1', gate_test.mint('booking')),
    ('booking_bad_service', gate_test.mint('booking')),
    ('booking_draft', gate_test.mint('booking')),
    ('resource1', gate_test.mint('resource_enquiry')),
    ('resource_anon', gate_test.mint('resource_enquiry')),
    ('expired', gate_test.mint('contact', -5)),
    ('too_long', gate_test.mint('contact', 600)),
    ('wrong_key', gate_test.mint('contact', 60, 'test1', extensions.gen_random_bytes(32))),
    ('unknown_kid', gate_test.mint('contact', 60, 'nokey')),
    ('inactive_kid', gate_test.mint('contact', 60, 'old1', (SELECT secret FROM private.submission_gate_keys WHERE key_id = 'old1'))),
    ('contact_for_booking', gate_test.mint('contact')),
    ('booking_null_service', gate_test.mint('booking'));

-- ---------------------------------------------------------------------------
-- 1. Privileges
-- ---------------------------------------------------------------------------
SELECT gate_test.equals($$
    SELECT string_agg(r || ':' || t || ':' || p, ',' ORDER BY r, t, p)
    FROM unnest(ARRAY['anon','authenticated']) r,
         unnest(ARRAY['private.submission_gate_keys','private.submission_gate_uses']) t,
         unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
    WHERE has_table_privilege(r, t, p)
$$, NULL, 'API roles hold no privilege on the gate key and nonce tables');

SELECT gate_test.act_as('anon');
SELECT gate_test.fails($$SELECT count(*) FROM private.submission_gate_keys$$, 'anon cannot read gate keys', '42501');
SELECT gate_test.act_as('client');
SELECT gate_test.fails($$SELECT count(*) FROM private.submission_gate_uses$$, 'client cannot read consumed gates', '42501');
SELECT gate_test.fails($$INSERT INTO private.submission_gate_uses (nonce, action, expires_at) VALUES (gen_random_uuid(), 'contact', now() + interval '1 minute')$$,
    'client cannot forge a consumed gate', '42501');

-- ---------------------------------------------------------------------------
-- 2. Direct inserts (the REST write path) are refused
-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('anon');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message) VALUES ('contact_page','A','B','a@example.test','S','M')$$,
    'anon: direct contact insert refused', '42501');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message) SELECT 'contact_page','A','B','a@example.test','S','M' FROM generate_series(1, 500)$$,
    'anon: direct bulk contact insert (500 rows) refused', '42501');
SELECT gate_test.fails($$INSERT INTO public.consultation_requests (service_id, first_name, last_name, email, preferred_date) SELECT id,'A','B','a@example.test',current_date + 7 FROM public.services WHERE slug='gate-service'$$,
    'anon: direct booking insert refused', '42501');
SELECT gate_test.act_as('client');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message) VALUES ('contact_page','A','B','a@example.test','S','M')$$,
    'client: direct contact insert refused', '42501');
SELECT gate_test.fails($$INSERT INTO public.enquiries (source, resource_slug) VALUES ('resource','gate-resource')$$,
    'client: direct resource enquiry refused', '42501');
SELECT gate_test.fails($$INSERT INTO public.consultation_requests (service_id, first_name, last_name, email, preferred_date) SELECT id,'A','B','a@example.test',current_date + 7 FROM public.services WHERE slug='gate-service'$$,
    'client: direct booking insert refused', '42501');

-- ---------------------------------------------------------------------------
-- 3. Invalid gates are refused (each in a rolled-back subtransaction)
-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('anon');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'A','B','a@example.test','S','M')$$, gate_test.tok(n)), 'anon: ' || l || ' refused', '42501')
FROM (VALUES ('expired','expired gate'), ('too_long','gate valid for more than 120 s'), ('wrong_key','gate signed with another key'),
             ('unknown_kid','unknown key id'), ('inactive_kid','gate signed with an inactive key'), ('booking1','gate for another action')) AS v(n, l);
SELECT gate_test.fails($$SELECT public.submit_contact_enquiry('v1.test1.contact.9999999999.not-a-uuid.00','A','B','a@example.test','S','M')$$, 'anon: malformed gate refused', '42501');
SELECT gate_test.fails($$SELECT public.submit_contact_enquiry(NULL,'A','B','a@example.test','S','M')$$, 'anon: missing gate refused', '42501');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'A','B','a@example.test','S',repeat('x', 5001))$$, gate_test.tok('contact2')),
    'anon: CHECK constraints still apply through the RPC', '23514');

-- ---------------------------------------------------------------------------
-- 4. Valid gates: one row each, identity and status from the database
-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('anon');
SELECT gate_test.succeeds(format($$SELECT public.submit_contact_enquiry(%L,'Gate','Anon','anon@example.test','Gate subject','Gate message')$$, gate_test.tok('contact1')),
    'anon: contact enquiry through the RPC with a valid gate');
SELECT gate_test.fails(format($$SELECT public.submit_contact_enquiry(%L,'Gate','Anon','anon@example.test','Gate subject','Gate message')$$, gate_test.tok('contact1')),
    'anon: the same gate cannot be used twice', '42501');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();

SELECT gate_test.act_as('anon');
SELECT gate_test.succeeds(format($$SELECT public.submit_consultation_request(%L,(SELECT id FROM public.services WHERE slug='gate-service'),'Gate','Book','book@example.test',NULL,current_date + 7,NULL)$$, gate_test.tok('booking1')),
    'anon: booking through the RPC with a valid gate');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();
SELECT gate_test.act_as('anon');
SELECT gate_test.fails(format($$SELECT public.submit_consultation_request(%L,'00000000-0000-4000-8000-0000000000aa','Gate','Book','book@example.test',NULL,current_date + 7,NULL)$$, gate_test.tok('booking_bad_service')),
    'anon: booking for an unknown service still refused by the trigger', '22023');
SELECT gate_test.fails(format($$SELECT public.submit_consultation_request(%L,'00000000-0000-4000-8000-0000000000c2','Gate','Book','book@example.test',NULL,current_date + 7,NULL)$$, gate_test.tok('booking_draft')),
    'anon: booking for an unpublished service still refused', '22023');
SELECT gate_test.succeeds(format($$SELECT public.submit_consultation_request(%L,NULL,'Gate','NoService','nosvc@example.test',NULL,current_date + 7,NULL)$$, gate_test.tok('booking_null_service')),
    'anon: a booking without a service is accepted by the schema (service_id is nullable; the app requires one)');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();
SELECT gate_test.act_as('anon');
SELECT gate_test.fails(format($$SELECT public.submit_resource_enquiry(%L,'gate-resource')$$, gate_test.tok('resource_anon')),
    'anon: cannot execute the resource enquiry RPC', '42501');

SELECT gate_test.act_as('client');
SELECT gate_test.succeeds(format($$SELECT public.submit_resource_enquiry(%L,'gate-resource')$$, gate_test.tok('resource1')),
    'client: resource enquiry through the RPC with a valid gate');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();
SELECT gate_test.act_as('client');
SELECT gate_test.succeeds(format($$SELECT public.submit_contact_enquiry(%L,'Gina','Gate','x@example.test','Client subject','Client message')$$, gate_test.tok('contact_client')),
    'client: contact enquiry through the RPC with a valid gate');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();

-- A gate for one action never opens another action in the same transaction.
SELECT gate_test.act_as('anon');
SELECT gate_test.succeeds(format($$SELECT private.consume_submission_gate(%L, 'contact')$$, gate_test.tok('contact_for_booking')),
    'anon: consumes a contact gate');
SELECT gate_test.fails($$INSERT INTO public.consultation_requests (service_id, first_name, last_name, email, preferred_date) SELECT id,'A','B','a@example.test',current_date + 7 FROM public.services WHERE slug='gate-service'$$,
    'anon: a contact gate does not open the booking table', '42501');
SELECT gate_test.act_as('superuser'); SELECT gate_test.reset();

SELECT gate_test.act_as('superuser');
SELECT gate_test.equals($$SELECT source || '|' || status || '|' || coalesce(user_id::text, 'null') FROM public.enquiries WHERE subject = 'Gate subject'$$,
    'contact_page|new|null', 'anon enquiry stored as contact_page, status new, no owner');
SELECT gate_test.equals($$SELECT coalesce(user_id::text, 'null') || '|' || status FROM public.enquiries WHERE subject = 'Client subject'$$,
    '00000000-0000-0000-0000-0000000000a1|new', 'client enquiry owned by the client (from auth.uid(), not a parameter)');
SELECT gate_test.equals($$SELECT user_id || '|' || resource_title || '|' || email FROM public.enquiries WHERE source = 'resource'$$,
    '00000000-0000-0000-0000-0000000000a1|Gate Resource|gate-client@example.test', 'resource enquiry: owner, title and email filled by the trigger');
SELECT gate_test.equals($$SELECT status || '|' || coalesce(user_id::text, 'null') FROM public.consultation_requests WHERE email = 'book@example.test'$$,
    'pending|null', 'anon booking stored as pending with no owner');
SELECT gate_test.equals($$SELECT count(*)::text FROM public.enquiries WHERE first_name = 'A'$$, '0', 'no row from any refused attempt was stored');

-- ---------------------------------------------------------------------------
-- 5. Reads and admin updates are unchanged
-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('client');
SELECT gate_test.equals($$SELECT count(*)::text FROM public.enquiries$$, '2', 'client reads only their own two enquiries');
SELECT gate_test.act_as('anon');
SELECT gate_test.fails($$SELECT count(*) FROM public.enquiries$$, 'anon still cannot read enquiries', '42501');
SELECT gate_test.act_as('admin');
SELECT gate_test.equals($$SELECT count(*)::text FROM public.enquiries$$, '3', 'admin reads all enquiries');
SELECT gate_test.succeeds($$UPDATE public.consultation_requests SET status = 'confirmed' WHERE email = 'book@example.test'$$, 'admin can still update a booking status');
SELECT gate_test.act_as('client');
SELECT gate_test.equals($$WITH u AS (UPDATE public.enquiries SET status = 'resolved' RETURNING 1) SELECT count(*)::text FROM u$$, '0', 'client still cannot update a status');

-- ---------------------------------------------------------------------------
SELECT gate_test.act_as('superuser');
DO $$
DECLARE v_passed INT := current_setting('gate_test.passed')::int; v_failed INT := current_setting('gate_test.failed')::int;
BEGIN
    IF v_failed > 0 THEN RAISE EXCEPTION 'Submission gate tests: % passed, % FAILED', v_passed, v_failed; END IF;
    RAISE NOTICE 'Submission gate tests: all % passed', v_passed;
END $$;
ROLLBACK;
