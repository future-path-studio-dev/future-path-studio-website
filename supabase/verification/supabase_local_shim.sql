-- Minimal stand-in for the parts of a Supabase database that the migration
-- relies on, so it can be tested on a plain, disposable PostgreSQL server.
--
-- NEVER run this against a Supabase project (local, dev or production): those
-- already have these roles and the real auth schema.
--
-- Run it once as a superuser on an empty database, then run the migration as
-- the non-superuser "postgres" role, exactly as Supabase does.
--
-- What it reproduces:
--   * roles: postgres (NOT a superuser, as on Supabase), anon, authenticated,
--     service_role (bypasses RLS), supabase_auth_admin (owns auth.users and is
--     the role GoTrue uses when it inserts a new user)
--   * auth.users with the columns the migration reads
--   * auth.uid() / auth.role() / auth.jwt(), copied from Supabase: they read
--     the request.jwt.claims setting that PostgREST sets for every request
--   * Supabase's default privileges: every table, function and sequence that
--     "postgres" creates in public is granted to anon, authenticated and
--     service_role automatically. The migration must revoke what it does not
--     want exposed; this shim makes sure the tests notice if it does not.

CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE;
CREATE ROLE anon NOLOGIN NOINHERIT;
CREATE ROLE authenticated NOLOGIN NOINHERIT;
CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
CREATE ROLE supabase_auth_admin NOLOGIN NOINHERIT;
GRANT anon, authenticated, service_role TO postgres;

ALTER SCHEMA public OWNER TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, supabase_auth_admin;

CREATE SCHEMA auth AUTHORIZATION supabase_auth_admin;
GRANT USAGE ON SCHEMA auth TO postgres, anon, authenticated, service_role;

CREATE TABLE auth.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT,
    raw_user_meta_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    raw_app_meta_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE auth.users OWNER TO supabase_auth_admin;
-- On Supabase, postgres can reference auth.users and add triggers to it.
GRANT ALL ON auth.users TO postgres;

CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
    SELECT coalesce(
        nullif(current_setting('request.jwt.claim.sub', true), ''),
        (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    )::uuid
$$;

CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT coalesce(
        nullif(current_setting('request.jwt.claim.role', true), ''),
        (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
    )::text
$$;

CREATE FUNCTION auth.jwt() RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT coalesce(
        nullif(current_setting('request.jwt.claim', true), ''),
        nullif(current_setting('request.jwt.claims', true), '')
    )::jsonb
$$;

ALTER FUNCTION auth.uid() OWNER TO supabase_auth_admin;
ALTER FUNCTION auth.role() OWNER TO supabase_auth_admin;
ALTER FUNCTION auth.jwt() OWNER TO supabase_auth_admin;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
