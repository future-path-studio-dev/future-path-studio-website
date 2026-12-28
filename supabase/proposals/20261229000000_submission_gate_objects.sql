-- ===========================================================================
-- PROPOSED MIGRATION, PART A OF 2 — NOT APPLIED TO ANY HOSTED DATABASE.
-- Needs written approval. See docs/PUBLIC_SUBMISSION_SECURITY.md.
--
-- Signed submission gate: objects only. Applying this part changes nothing
-- for existing inserts; part B (…_submission_gate_enforce.sql) turns the gate
-- on. Order: A → provision key → deploy app that uses the RPCs → B.
--
-- Problem: anon and authenticated hold column INSERT grants on
-- public.enquiries and public.consultation_requests (initial schema §9), so
-- anyone with the publishable key can POST rows straight to the Supabase REST
-- API, skipping the CAPTCHA and rate limits in the Server Actions — including
-- hundreds of rows in one request.
--
-- Design:
--   * The Next.js server, after CAPTCHA and rate limiting pass, mints a gate
--     token: v1.<key_id>.<action>.<expires_unix>.<nonce_uuid>.<hmac_hex>
--     HMAC-SHA-256 over the first five parts with a key known only to the
--     server and this database. The token never reaches the browser.
--   * The server calls one SECURITY INVOKER RPC per form. The RPC consumes the
--     token (private.consume_submission_gate: SECURITY DEFINER, checks the
--     signature, action, expiry ≤ 120 s and single use) and inserts exactly
--     one row as the caller (anon / authenticated). The existing triggers,
--     auth.uid() identity, column grants and CHECK constraints all still apply.
--   * Part B adds "a gate was consumed for this action in this transaction" to
--     the INSERT policies, so a direct REST insert (its own transaction, no
--     gate) is refused.
--   * No service-role or secret API key is involved anywhere.
-- ===========================================================================

-- Supabase already has pgcrypto in the "extensions" schema; both statements
-- are then no-ops. (Preflight: confirm extensions.hmac exists.)
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Not in the API's exposed schemas (Supabase exposes "public" and
-- "graphql_public" by default; preflight confirms "private" is not exposed).
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
-- USAGE lets RLS policies and the RPCs call the two gate functions below.
-- The tables get no grants, so they stay unreadable to API roles.
GRANT USAGE ON SCHEMA private TO anon, authenticated;

-- One row per key. The secret is inserted by hand per environment (never in a
-- migration or the repository). Two active keys allow rotation without
-- downtime.
CREATE TABLE IF NOT EXISTS private.submission_gate_keys (
    key_id TEXT PRIMARY KEY CHECK (key_id ~ '^[a-z0-9]{1,16}$'),
    secret BYTEA NOT NULL CHECK (octet_length(secret) >= 32),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Consumed nonces (replay protection) and the transaction that consumed them.
CREATE TABLE IF NOT EXISTS private.submission_gate_uses (
    nonce UUID PRIMARY KEY,
    action TEXT NOT NULL,
    xact_id XID8 NOT NULL DEFAULT pg_current_xact_id(),
    expires_at TIMESTAMPTZ NOT NULL
);

REVOKE ALL ON TABLE private.submission_gate_keys, private.submission_gate_uses FROM PUBLIC, anon, authenticated;

-- Verifies and consumes a gate token, or raises 42501 with one generic
-- message (nothing about which check failed is revealed to the caller).
CREATE OR REPLACE FUNCTION private.consume_submission_gate(p_token TEXT, p_action TEXT)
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
    v_expected TEXT;
BEGIN
    IF p_token IS NULL OR pg_catalog.length(p_token) > 200 THEN
        RAISE EXCEPTION 'Submission not authorised' USING ERRCODE = '42501';
    END IF;

    v_parts := pg_catalog.string_to_array(p_token, '.');
    IF pg_catalog.array_length(v_parts, 1) IS DISTINCT FROM 6
       OR v_parts[1] <> 'v1'
       OR v_parts[3] IS DISTINCT FROM p_action
       OR v_parts[4] !~ '^[0-9]{10}$'
       OR v_parts[5] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR v_parts[6] !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Submission not authorised' USING ERRCODE = '42501';
    END IF;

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

    v_expected := pg_catalog.encode(
        extensions.hmac(pg_catalog.convert_to(pg_catalog.array_to_string(v_parts[1:5], '.'), 'UTF8'), v_secret, 'sha256'),
        'hex');
    IF v_expected <> v_parts[6] THEN
        RAISE EXCEPTION 'Submission not authorised' USING ERRCODE = '42501';
    END IF;

    INSERT INTO private.submission_gate_uses (nonce, action, expires_at)
    VALUES (v_parts[5]::UUID, p_action, pg_catalog.to_timestamp(v_expires))
    ON CONFLICT (nonce) DO NOTHING;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Submission not authorised' USING ERRCODE = '42501';
    END IF;

    -- Bounded clean-up of long-expired nonces (a token past its expiry is
    -- rejected above anyway, so deleting its nonce cannot enable a replay).
    DELETE FROM private.submission_gate_uses
    WHERE nonce IN (
        SELECT u.nonce FROM private.submission_gate_uses AS u
        WHERE u.expires_at < pg_catalog.now() - INTERVAL '10 minutes'
        LIMIT 50
    );
END;
$$;

-- True only inside the transaction that consumed a gate for this action.
-- A direct REST insert runs in its own transaction with no consumed gate.
CREATE OR REPLACE FUNCTION private.submission_gate_open(p_action TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM private.submission_gate_uses AS u
        WHERE u.action = p_action
          AND u.xact_id = pg_catalog.pg_current_xact_id_if_assigned()
    );
$$;

REVOKE ALL ON FUNCTION private.consume_submission_gate(TEXT, TEXT), private.submission_gate_open(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.consume_submission_gate(TEXT, TEXT), private.submission_gate_open(TEXT) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPCs called by the Next.js server through the visitor's own cookie client.
-- SECURITY INVOKER: they insert as anon / authenticated, so the existing
-- triggers (owner from auth.uid(), status, published service / resource
-- checks), column grants, RLS and CHECK constraints are unchanged. Exactly one
-- row per call; the caller cannot choose user_id, status or created_at.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.submit_contact_enquiry(
    p_gate TEXT, p_first_name TEXT, p_last_name TEXT, p_email TEXT, p_subject TEXT, p_message TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    PERFORM private.consume_submission_gate(p_gate, 'contact');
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
    PERFORM private.consume_submission_gate(p_gate, 'booking');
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
    PERFORM private.consume_submission_gate(p_gate, 'resource_enquiry');
    INSERT INTO public.enquiries (source, resource_slug) VALUES ('resource', p_resource_slug);
END;
$$;

REVOKE ALL ON FUNCTION
    public.submit_contact_enquiry(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT),
    public.submit_consultation_request(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, DATE, TEXT),
    public.submit_resource_enquiry(TEXT, TEXT)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
    public.submit_contact_enquiry(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT),
    public.submit_consultation_request(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, DATE, TEXT)
TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_resource_enquiry(TEXT, TEXT) TO authenticated;
