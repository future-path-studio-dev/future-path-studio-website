-- ===========================================================================
-- Signed submission gate (S1/S2 database side). Version 2.
--
-- NOT APPLIED TO ANY HOSTED DATABASE. Applying it to hosted dev needs written
-- approval and follows docs/PUBLIC_SUBMISSION_SECURITY.md §8 (rollout) and
-- docs/HOSTED_DEV_RUNBOOK.md. Production is out of scope.
--
-- Problem: anon and authenticated hold column INSERT grants on
-- public.enquiries and public.consultation_requests (initial schema §9) and
-- permissive INSERT policies, so anyone with the publishable key could POST
-- rows straight to the REST (or GraphQL) API, skipping the CAPTCHA and rate
-- limits in the Server Actions, including hundreds of rows in one request.
--
-- Design (one migration, so the gate is enforced the moment it exists):
--   * After CAPTCHA and rate limiting pass, the Next.js server mints a token
--       v2.<key_id>.<action>.<expires_unix>.<nonce_uuid>.<mac_hex>
--     mac = HMAC-SHA-256(key, "v2|key_id|action|expires|nonce|subject|payload_sha256")
--     subject is the caller's auth.uid() (or "anon") and payload_sha256 the
--     digest of the exact values being inserted. Neither is in the token: the
--     database recomputes both, so a token works only for that action, that
--     identity and those values. The token never reaches the browser.
--   * The server calls one SECURITY INVOKER RPC per form. The RPC consumes the
--     token (private.consume_submission_gate, SECURITY DEFINER: signature,
--     action, expiry <= 120 s, single use) and inserts one row as the caller
--     (anon / authenticated), so the existing triggers, auth.uid() identity,
--     column grants, RLS and CHECK constraints all still apply.
--   * The INSERT policies require private.claim_submission_gate(action, id,
--     <the new row's own values>): a gate consumed in THIS transaction, by
--     THIS identity, for exactly THESE values, not yet used by another row.
--     One token = at most one row with the signed values, whatever the entry
--     point (REST, GraphQL, RPC).
--   * No service-role or secret API key is involved anywhere.
-- Rollback: supabase/rollback/20261229000000_submission_gate_close.sql. It
-- CLOSES public inserts; it never reopens direct writes.
-- ===========================================================================

-- Supabase already has pgcrypto in "extensions"; both are then no-ops.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Not an API-exposed schema (preflight confirms only "public" and
-- "graphql_public" are exposed).
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
-- USAGE lets RLS policies and the RPCs call the gate functions. The tables
-- get no grants, so they stay unreadable and unwritable to API roles.
GRANT USAGE ON SCHEMA private TO anon, authenticated;

-- One row per key. Created with private.create_submission_gate_key() so the
-- secret never appears in a migration, the repository or a query text. Two
-- active keys allow rotation without downtime.
CREATE TABLE IF NOT EXISTS private.submission_gate_keys (
    key_id TEXT PRIMARY KEY CHECK (key_id ~ '^[a-z0-9]{1,16}$'),
    secret BYTEA NOT NULL CHECK (octet_length(secret) >= 32),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Consumed nonces (replay protection), who consumed them, in which
-- transaction, and which inserted row used them.
CREATE TABLE IF NOT EXISTS private.submission_gate_uses (
    nonce UUID PRIMARY KEY,
    action TEXT NOT NULL CHECK (action IN ('contact', 'booking', 'resource_enquiry')),
    subject TEXT NOT NULL,
    payload_digest TEXT NOT NULL CHECK (payload_digest ~ '^[0-9a-f]{64}$'),
    xact_id XID8 NOT NULL DEFAULT pg_current_xact_id(),
    expires_at TIMESTAMPTZ NOT NULL,
    claimed_row UUID
);
CREATE INDEX IF NOT EXISTS submission_gate_uses_xact_idx ON private.submission_gate_uses (xact_id);
CREATE INDEX IF NOT EXISTS submission_gate_uses_expires_idx ON private.submission_gate_uses (expires_at);

-- Explicit: hosted Supabase may hand out default privileges.
REVOKE ALL ON TABLE private.submission_gate_keys, private.submission_gate_uses
    FROM PUBLIC, anon, authenticated, service_role;

-- SHA-256 (hex) of the submitted values, each length-prefixed so field
-- boundaries cannot be shifted: NULL -> "~", otherwise "<utf8 bytes>:<value>",
-- joined with "|". features/submissions/gateToken.ts computes the same.
CREATE OR REPLACE FUNCTION private.submission_payload_digest(p_fields TEXT[])
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
        pg_catalog.array_to_string(ARRAY(
            SELECT CASE WHEN f IS NULL THEN '~'
                        ELSE pg_catalog.octet_length(pg_catalog.convert_to(f, 'UTF8'))::TEXT || ':' || f END
            FROM pg_catalog.unnest(p_fields) WITH ORDINALITY AS t(f, i)
            ORDER BY i), '|'),
        'UTF8'), 'sha256'), 'hex');
$$;

-- Verifies and consumes a gate token, or raises 42501 with one generic
-- message (which check failed is never revealed).
CREATE OR REPLACE FUNCTION private.consume_submission_gate(p_token TEXT, p_action TEXT, p_payload TEXT[])
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_parts TEXT[];
    v_secret BYTEA;
    v_expires BIGINT;
    v_now BIGINT := floor(extract(epoch FROM pg_catalog.now()));
    -- Identity from the verified JWT (PostgREST sets it); never a parameter.
    v_subject TEXT := coalesce((SELECT auth.uid())::TEXT, 'anon');
    v_expected BYTEA;
    v_digest TEXT;
BEGIN
    IF p_token IS NULL OR pg_catalog.length(p_token) > 200 OR p_payload IS NULL THEN
        RAISE EXCEPTION 'Submission not authorised' USING ERRCODE = '42501';
    END IF;

    v_parts := pg_catalog.string_to_array(p_token, '.');
    IF pg_catalog.array_length(v_parts, 1) IS DISTINCT FROM 6
       OR v_parts[1] <> 'v2'
       OR v_parts[2] !~ '^[a-z0-9]{1,16}$'
       OR v_parts[3] IS DISTINCT FROM p_action
       OR v_parts[4] !~ '^[0-9]{10}$'
       OR v_parts[5] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR v_parts[6] !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Submission not authorised' USING ERRCODE = '42501';
    END IF;

    -- Minted with a 60 s lifetime; up to 120 s ahead tolerates clock skew.
    v_expires := v_parts[4]::BIGINT;
    IF v_expires < v_now OR v_expires > v_now + 120 THEN
        RAISE EXCEPTION 'Submission not authorised' USING ERRCODE = '42501';
    END IF;

    SELECT k.secret INTO v_secret
    FROM private.submission_gate_keys AS k
    WHERE k.key_id = v_parts[2] AND k.active;
    IF v_secret IS NULL THEN
        RAISE EXCEPTION 'Submission not authorised' USING ERRCODE = '42501';
    END IF;

    v_digest := private.submission_payload_digest(p_payload);
    v_expected := extensions.hmac(pg_catalog.convert_to(pg_catalog.concat_ws('|',
        'v2', v_parts[2], p_action, v_parts[4], v_parts[5], v_subject, v_digest), 'UTF8'),
        v_secret, 'sha256');
    -- Compare digests of both MACs: the comparison time then says nothing
    -- useful about the expected MAC.
    IF extensions.digest(v_expected, 'sha256')
       IS DISTINCT FROM extensions.digest(pg_catalog.decode(v_parts[6], 'hex'), 'sha256') THEN
        RAISE EXCEPTION 'Submission not authorised' USING ERRCODE = '42501';
    END IF;

    -- Single use. A concurrent replay waits for this transaction: if it
    -- commits, the replay finds the nonce and is refused; if it rolls back
    -- (the insert failed), nothing was used and the token stays valid.
    INSERT INTO private.submission_gate_uses (nonce, action, subject, payload_digest, expires_at)
    VALUES (v_parts[5]::UUID, p_action, v_subject, v_digest, pg_catalog.to_timestamp(v_expires))
    ON CONFLICT (nonce) DO NOTHING;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Submission not authorised' USING ERRCODE = '42501';
    END IF;

    -- Bounded clean-up of long-expired nonces (an expired token is refused
    -- above anyway, so deleting its nonce cannot enable a replay).
    DELETE FROM private.submission_gate_uses
    WHERE nonce IN (
        SELECT u.nonce FROM private.submission_gate_uses AS u
        WHERE u.expires_at < pg_catalog.now() - INTERVAL '10 minutes'
        LIMIT 50
    );
END;
$$;

-- Called from the INSERT policies, once per new row, with the row's own
-- values (after the BEFORE triggers). True only when a gate for this action
-- was consumed in THIS transaction, by THIS identity, for exactly THESE
-- values, and is not used by another row; it then records the row. A direct
-- REST or GraphQL insert has no consumed gate; values other than the signed
-- ones do not match; two rows can never share one gate.
CREATE OR REPLACE FUNCTION private.claim_submission_gate(p_action TEXT, p_row UUID, p_payload TEXT[])
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_xact XID8 := pg_catalog.pg_current_xact_id_if_assigned();
    v_nonce UUID;
BEGIN
    IF v_xact IS NULL OR p_row IS NULL OR p_payload IS NULL THEN
        RETURN FALSE;
    END IF;
    SELECT u.nonce INTO v_nonce
    FROM private.submission_gate_uses AS u
    WHERE u.xact_id = v_xact
      AND u.action = p_action
      AND u.subject = coalesce((SELECT auth.uid())::TEXT, 'anon')
      AND u.payload_digest = private.submission_payload_digest(p_payload)
      AND (u.claimed_row IS NULL OR u.claimed_row = p_row)
    ORDER BY (u.claimed_row IS NOT DISTINCT FROM p_row) DESC
    LIMIT 1
    FOR UPDATE;
    IF v_nonce IS NULL THEN
        RETURN FALSE;
    END IF;
    UPDATE private.submission_gate_uses SET claimed_row = p_row WHERE nonce = v_nonce;
    RETURN TRUE;
END;
$$;

-- Provisioning: generates a key INSIDE the database and returns it (hex) once,
-- so it never appears in query text or logs. Owner (postgres) only.
--   SELECT private.create_submission_gate_key('k1');
CREATE OR REPLACE FUNCTION private.create_submission_gate_key(p_key_id TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_secret BYTEA := extensions.gen_random_bytes(32);
BEGIN
    INSERT INTO private.submission_gate_keys (key_id, secret) VALUES (p_key_id, v_secret);
    RETURN pg_catalog.encode(v_secret, 'hex');
END;
$$;

REVOKE ALL ON FUNCTION
    private.submission_payload_digest(TEXT[]),
    private.consume_submission_gate(TEXT, TEXT, TEXT[]),
    private.claim_submission_gate(TEXT, UUID, TEXT[]),
    private.create_submission_gate_key(TEXT)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
    private.consume_submission_gate(TEXT, TEXT, TEXT[]),
    private.claim_submission_gate(TEXT, UUID, TEXT[])
TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPCs called by the Next.js server through the visitor's own cookie client.
-- SECURITY INVOKER: they insert as anon / authenticated, so the existing
-- triggers (owner from auth.uid(), status, created_at, published service /
-- resource checks), column grants, RLS and CHECK constraints are unchanged.
-- One row per call; the caller cannot choose user_id, status or created_at.
-- The payload array lists exactly the values inserted, in this order (see
-- features/submissions/gatedWrites.ts).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.submit_contact_enquiry(
    p_gate TEXT, p_first_name TEXT, p_last_name TEXT, p_email TEXT, p_subject TEXT, p_message TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    PERFORM private.consume_submission_gate(p_gate, 'contact',
        ARRAY[p_first_name, p_last_name, p_email, p_subject, p_message]);
    INSERT INTO public.enquiries (source, first_name, last_name, email, subject, message)
    VALUES ('contact_page', p_first_name, p_last_name, p_email, p_subject, p_message);
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_consultation_request(
    p_gate TEXT, p_service_id UUID, p_first_name TEXT, p_last_name TEXT, p_email TEXT,
    p_phone TEXT, p_preferred_date DATE, p_message TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    -- to_char, not ::text, so the digest does not depend on DateStyle.
    PERFORM private.consume_submission_gate(p_gate, 'booking',
        ARRAY[p_service_id::TEXT, p_first_name, p_last_name, p_email, p_phone,
              pg_catalog.to_char(p_preferred_date, 'YYYY-MM-DD'), p_message]);
    -- The schema allows NULL (a deleted service); a new booking needs one.
    IF p_service_id IS NULL THEN
        RAISE EXCEPTION 'The selected service is not available' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.consultation_requests (service_id, first_name, last_name, email, phone, preferred_date, message)
    VALUES (p_service_id, p_first_name, p_last_name, p_email, p_phone, p_preferred_date, p_message);
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_resource_enquiry(p_gate TEXT, p_resource_slug TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    PERFORM private.consume_submission_gate(p_gate, 'resource_enquiry', ARRAY[p_resource_slug]);
    INSERT INTO public.enquiries (source, resource_slug) VALUES ('resource', p_resource_slug);
END;
$$;

-- Explicit revokes: hosted default privileges grant EXECUTE on new public
-- functions to anon, authenticated and service_role directly.
REVOKE ALL ON FUNCTION
    public.submit_contact_enquiry(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT),
    public.submit_consultation_request(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, DATE, TEXT),
    public.submit_resource_enquiry(TEXT, TEXT)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
    public.submit_contact_enquiry(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT),
    public.submit_consultation_request(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, DATE, TEXT)
TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_resource_enquiry(TEXT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- Enforcement: the initial-schema INSERT policies, plus the gate claim.
-- CASE (not OR) so only the claim for the row's own source is evaluated.
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS enquiries_insert_contact_or_resource ON public.enquiries;
CREATE POLICY enquiries_insert_contact_or_resource
ON public.enquiries FOR INSERT TO anon, authenticated
WITH CHECK (
    user_id IS NOT DISTINCT FROM (SELECT auth.uid())
    AND CASE source
        WHEN 'contact_page' THEN
            resource_id IS NULL
            AND resource_slug IS NULL
            AND resource_title IS NULL
            AND private.claim_submission_gate('contact', id,
                    ARRAY[first_name, last_name, email, subject, message])
        WHEN 'resource' THEN
            (SELECT auth.uid()) IS NOT NULL
            AND resource_id IS NOT NULL
            AND resource_slug IS NOT NULL
            AND resource_title IS NOT NULL
            -- Contract (DATA_CONTRACT.md §8): the server sends only the slug.
            -- The BEFORE trigger fills subject and message only when they are
            -- empty, so require exactly the values it derives: a caller cannot
            -- add its own text to a resource enquiry. If the trigger's defaults
            -- ever change, these two lines must change with them (the gate and
            -- RLS suites fail otherwise).
            AND subject = pg_catalog.left('Resource enquiry: ' || resource_title, 150)
            AND message = 'Sent with the "Enquire About This Resource" button. No message was added.'
            -- The trigger has replaced resource_slug with the published
            -- resource's own slug; it equals the signed value when it matched.
            AND private.claim_submission_gate('resource_enquiry', id, ARRAY[resource_slug])
        ELSE FALSE
    END
);

DROP POLICY IF EXISTS consultation_requests_insert ON public.consultation_requests;
CREATE POLICY consultation_requests_insert
ON public.consultation_requests FOR INSERT TO anon, authenticated
WITH CHECK (
    user_id IS NOT DISTINCT FROM (SELECT auth.uid())
    AND private.claim_submission_gate('booking', id,
            ARRAY[service_id::TEXT, first_name, last_name, email, phone,
                  pg_catalog.to_char(preferred_date, 'YYYY-MM-DD'), message])
);
