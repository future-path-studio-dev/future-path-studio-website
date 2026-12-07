-- Read-only privilege and structure snapshot for the six public tables.
-- Safe on hosted Supabase: it only reads catalogs. Used to compare the hosted
-- dev project with a disposable local database (see
-- docs/hosted-dev-verification.md). Returns one JSON value.
--
--   supabase db query --read-only --remote=<dev ref> -f supabase/verification/privilege_snapshot.sql
--
-- Never run it against production without the team's approval; it changes
-- nothing, but production is out of scope for this verification.

SELECT json_build_object(
 'owners', (SELECT json_object_agg(c.relname, pg_get_userbyid(c.relowner) ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'),
 'rls', (SELECT json_object_agg(c.relname, c.relrowsecurity::text || '/' || c.relforcerowsecurity::text ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'),
 'table_privs', (SELECT json_object_agg(r || ':' || t, (SELECT coalesce(string_agg(p, ',' ORDER BY p), '-') FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p WHERE has_table_privilege(r, 'public.'||t, p)) ORDER BY r, t)
                 FROM unnest(ARRAY['anon','authenticated','service_role']) r CROSS JOIN unnest(ARRAY['consultation_requests','enquiries','profiles','resources','saved_resources','services']) t),
 'column_privs', (SELECT json_object_agg(k, v ORDER BY k) FROM (
    SELECT r || ':' || c.relname || ':' || p AS k, string_agg(a.attname, ',' ORDER BY a.attname) AS v
    FROM unnest(ARRAY['anon','authenticated','service_role']) r CROSS JOIN unnest(ARRAY['INSERT','UPDATE']) p
    JOIN pg_class c ON c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE has_column_privilege(r, c.oid, a.attnum, p) AND NOT has_table_privilege(r, c.oid, p)
    GROUP BY 1) s),
 'function_exec', (SELECT json_object_agg(p.proname, (SELECT coalesce(string_agg(r, ',' ORDER BY r), '-') FROM unnest(ARRAY['anon','authenticated','service_role','public']) r WHERE CASE WHEN r='public' THEN coalesce(p.proacl::text,'') ~ '(^|[{,])=X' ELSE has_function_privilege(r, p.oid, 'EXECUTE') END) || ' | definer=' || p.prosecdef || ' | owner=' || pg_get_userbyid(p.proowner) ORDER BY p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'),
 'triggers', (SELECT json_agg(c.relnamespace::regnamespace || '.' || c.relname || ':' || t.tgname || ':' || t.tgfoid::regproc ORDER BY c.relnamespace::regnamespace::text, c.relname, t.tgname) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE NOT t.tgisinternal AND (c.relnamespace='public'::regnamespace OR t.tgname IN ('on_auth_user_created','on_auth_user_email_changed'))),
 'policies', (SELECT json_agg(tablename || ':' || policyname || ':' || cmd || ':' || array_to_string(roles, '+') || ':' || md5(coalesce(qual,'') || '|' || coalesce(with_check,'')) ORDER BY tablename, policyname) FROM pg_policies WHERE schemaname='public'),
 -- Effective privileges a NEW table would get from postgres's default privileges in public
 -- (per-schema entries add to the global ones, so compare the effect, not the stored rows).
 'default_table_grants_for_new_tables', (SELECT json_object_agg(r, coalesce((SELECT string_agg(DISTINCT x.privilege_type, ',' ORDER BY x.privilege_type)
     FROM pg_default_acl d, aclexplode(d.defaclacl) x
     WHERE d.defaclrole = 'postgres'::regrole AND d.defaclnamespace IN (0, 'public'::regnamespace) AND d.defaclobjtype = 'r'
       AND x.grantee = r::regrole), '-') ORDER BY r) FROM unnest(ARRAY['anon','authenticated','service_role']) r),
 'service_role_attrs', (SELECT rolbypassrls::text || '/super=' || rolsuper FROM pg_roles WHERE rolname='service_role')
) AS snapshot;
