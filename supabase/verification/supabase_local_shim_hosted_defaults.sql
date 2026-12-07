-- Optional overlay for supabase_local_shim.sql: reproduces the default
-- privileges observed on the hosted future-path-studio-dev project
-- (read-only check, 6 December 2026), instead of Supabase's older defaults.
--
-- NEVER run this against a Supabase project. Disposable local databases only.
--
-- Run it as the superuser AFTER supabase_local_shim.sql and BEFORE the
-- migration. Without it, the shim imitates the older Supabase behaviour, where
-- every table and function "postgres" creates in public is granted to anon,
-- authenticated and service_role.
--
-- Observed on hosted dev (pg_default_acl, FOR ROLE postgres IN SCHEMA public):
--   tables:    postgres=arwdDxtm, anon=Dxtm, authenticated=Dxtm, service_role=Dxtm
--              (Dxtm = TRUNCATE, REFERENCES, TRIGGER, MAINTAIN; no SELECT,
--              INSERT, UPDATE or DELETE)
--   functions: postgres=X only (no extra EXECUTE for anon, authenticated
--              or service_role)
--   sequences: postgres=rwU only
--
-- Per-schema default privileges are ADDED to the global ones, so the REVOKEs
-- below only remove what supabase_local_shim.sql added. The resulting table,
-- column and function privileges after the migration were compared with the
-- hosted project using privilege_snapshot.sql and are identical.
--
-- Consequence: tables created by the migration give service_role no SELECT,
-- INSERT, UPDATE or DELETE, because the migration grants service_role nothing.
-- service_role still has BYPASSRLS, but grants are checked before RLS.

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    GRANT TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLES TO anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
