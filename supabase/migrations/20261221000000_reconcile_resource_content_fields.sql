-- The Future Path Studio
-- Reconcile public.resources with the hosted development database (W5-B2).
--
-- On 11 December 2026 four columns and two indexes were added to
-- public.resources on future-path-studio-dev by hand (the SQL from PR #34's
-- 20261211000000_add_resource_content_fields.sql). They were never recorded in
-- migration history. This forward migration records them. It does not modify
-- 20261127000000_initial_schema.sql.
--
-- Scope (nothing else is changed):
--   columns  meta, featured, sections, preview_slot
--   indexes  resources_one_featured_idx, resources_published_created_at_idx
--
-- Behaviour:
--   * Missing objects are created.
--   * Existing objects must match the definitions below exactly; any
--     difference raises an exception and the whole migration rolls back.
--     Nothing is silently skipped or altered. Columns must be ordinary
--     columns (not generated or identity); indexes must be valid, ready and
--     live.
--   * At most one resource may be featured. A featured resource that is
--     unpublished is left as it is: public queries never show unpublished
--     rows, and "featured must be published" is a separate, optional rule.
--   * The security preconditions of public.resources (RLS, the five policies
--     and their expressions, table privileges, no column privileges, no
--     triggers) must hold before anything changes, and still hold afterwards.
--   * No row is inserted, updated or deleted. No privilege is granted or
--     revoked.
--
-- Exposure: public.resources has table-level grants only (anon SELECT;
-- authenticated SELECT, INSERT, UPDATE, DELETE), which PostgreSQL applies to
-- new columns. Visitors can therefore read the new columns on PUBLISHED rows
-- only (policy resources_read_public_published), and only administrators can
-- write them (resources_admin_* policies). No further privilege is needed.
--
-- Local verification: supabase/verification/reconcile_resources.test.sql.

BEGIN;

-- pg_get_indexdef(), format_type() and the policy expressions in pg_policies
-- are then always schema-qualified, whatever the caller's search_path.
SET LOCAL search_path = pg_catalog;

DO $$
DECLARE
    tbl CONSTANT regclass := 'public.resources'::regclass;

    -- name, type, NOT NULL, default expression (NULL = no default)
    expected_columns CONSTANT text[][] := ARRAY[
        ARRAY['meta',         'text',    'false', NULL],
        ARRAY['featured',     'boolean', 'true',  'false'],
        ARRAY['sections',     'jsonb',   'false', NULL],
        ARRAY['preview_slot', 'boolean', 'true',  'false']
    ];

    -- name, exact pg_get_indexdef() output
    expected_indexes CONSTANT text[][] := ARRAY[
        ARRAY['resources_one_featured_idx',
              'CREATE UNIQUE INDEX resources_one_featured_idx ON public.resources USING btree (featured) WHERE (featured = true)'],
        ARRAY['resources_published_created_at_idx',
              'CREATE INDEX resources_published_created_at_idx ON public.resources USING btree (created_at DESC) WHERE (is_published = true)']
    ];

    -- name, permissive, roles, command, USING, WITH CHECK (as pg_policies shows them)
    expected_policies CONSTANT text[][] := ARRAY[
        ARRAY['resources_admin_delete', 'PERMISSIVE', '{authenticated}', 'DELETE',
              '( SELECT public.is_admin() AS is_admin)', NULL],
        ARRAY['resources_admin_insert', 'PERMISSIVE', '{authenticated}', 'INSERT',
              NULL, '( SELECT public.is_admin() AS is_admin)'],
        ARRAY['resources_admin_update', 'PERMISSIVE', '{authenticated}', 'UPDATE',
              '( SELECT public.is_admin() AS is_admin)', '( SELECT public.is_admin() AS is_admin)'],
        ARRAY['resources_read_authenticated_published_or_admin', 'PERMISSIVE', '{authenticated}', 'SELECT',
              '((is_published = true) OR ( SELECT public.is_admin() AS is_admin))', NULL],
        ARRAY['resources_read_public_published', 'PERMISSIVE', '{anon}', 'SELECT',
              '(is_published = true)', NULL]
    ];

    -- role, exact set of table privileges
    expected_privileges CONSTANT text[][] := ARRAY[
        ARRAY['anon',          'SELECT'],
        ARRAY['authenticated', 'DELETE,INSERT,SELECT,UPDATE']
    ];

    col text[];
    idx text[];
    pol text[];
    priv text[];
    phase text;
    found_type text;
    found_not_null boolean;
    found_default text;
    found_def text;
    found_generated "char";
    found_identity "char";
    found_valid boolean;
    found_ready boolean;
    found_live boolean;
    found_table oid;
    found_kind "char";
    found_count bigint;
    pending_columns text[] := ARRAY[]::text[];
    pending_indexes text[] := ARRAY[]::text[];
BEGIN
    -- Two passes over the same checks: 'before' (nothing has changed yet) and
    -- 'after' (everything must now exist and match exactly).
    FOREACH phase IN ARRAY ARRAY['before', 'after'] LOOP

        -- Row level security must be on.
        IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = tbl) THEN
            RAISE EXCEPTION '[%] Row level security is not enabled on public.resources', phase;
        END IF;

        -- Exactly the five expected policies, with the expected expressions.
        SELECT count(*) INTO found_count
        FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = 'resources';
        IF found_count <> array_length(expected_policies, 1) THEN
            RAISE EXCEPTION '[%] public.resources has % policies; expected %',
                phase, found_count, array_length(expected_policies, 1);
        END IF;
        FOREACH pol SLICE 1 IN ARRAY expected_policies LOOP
            IF NOT EXISTS (
                SELECT 1 FROM pg_policies p
                WHERE p.schemaname = 'public' AND p.tablename = 'resources'
                  AND p.policyname = pol[1]
                  AND p.permissive = pol[2]
                  AND p.roles::text = pol[3]
                  AND p.cmd = pol[4]
                  AND p.qual IS NOT DISTINCT FROM pol[5]
                  AND p.with_check IS NOT DISTINCT FROM pol[6]
            ) THEN
                RAISE EXCEPTION '[%] Policy % on public.resources is missing or has a changed definition', phase, pol[1];
            END IF;
        END LOOP;

        -- Exact table privileges for the client roles; no column privileges.
        FOREACH priv SLICE 1 IN ARRAY expected_privileges LOOP
            SELECT string_agg(p, ',' ORDER BY p) INTO found_def
            FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) AS p
            WHERE has_table_privilege(priv[1], tbl, p);
            IF found_def IS DISTINCT FROM priv[2] THEN
                RAISE EXCEPTION '[%] % has table privileges % on public.resources; expected %',
                    phase, priv[1], coalesce(found_def, 'none'), priv[2];
            END IF;
        END LOOP;
        IF EXISTS (
            SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = tbl AND a.attnum > 0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
        ) THEN
            RAISE EXCEPTION '[%] Unexpected column-level privileges on public.resources', phase;
        END IF;

        -- No triggers on public.resources (none are defined by the schema).
        IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = tbl AND NOT t.tgisinternal) THEN
            RAISE EXCEPTION '[%] Unexpected trigger on public.resources', phase;
        END IF;

        -- Columns.
        FOREACH col SLICE 1 IN ARRAY expected_columns LOOP
            SELECT format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid),
                   a.attgenerated, a.attidentity
            INTO found_type, found_not_null, found_default, found_generated, found_identity
            FROM pg_attribute a
            LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
            WHERE a.attrelid = tbl AND a.attname = col[1] AND a.attnum > 0 AND NOT a.attisdropped;

            IF NOT FOUND THEN
                IF phase = 'after' THEN
                    RAISE EXCEPTION '[after] Column public.resources.% was not created', col[1];
                END IF;
                pending_columns := pending_columns || col[1];
            ELSIF found_generated <> '' OR found_identity <> '' THEN
                RAISE EXCEPTION '[%] Column public.resources.% is incompatible: it is a generated or identity column (attgenerated %, attidentity %); expected an ordinary column',
                    phase, col[1], quote_literal(found_generated::text), quote_literal(found_identity::text);
            ELSIF found_type IS DISTINCT FROM col[2]
               OR found_not_null IS DISTINCT FROM (col[3] = 'true')
               OR found_default IS DISTINCT FROM col[4] THEN
                RAISE EXCEPTION '[%] Column public.resources.% is incompatible: type %, not null %, default %; expected type %, not null %, default %',
                    phase, col[1], found_type, found_not_null, coalesce(found_default, 'none'),
                    col[2], col[3], coalesce(col[4], 'none');
            END IF;
        END LOOP;

        -- Featured state: at most one featured resource. Whether it is published
        -- is not checked here (see the header).
        IF NOT (pending_columns @> ARRAY['featured']) THEN
            EXECUTE 'SELECT count(*) FROM public.resources WHERE featured' INTO found_count;
            IF found_count > 1 THEN
                RAISE EXCEPTION '[%] % resources are featured; at most one is allowed', phase, found_count;
            END IF;
        END IF;

        -- Indexes: the name must be free, or be exactly the expected index.
        FOREACH idx SLICE 1 IN ARRAY expected_indexes LOOP
            SELECT c.relkind INTO found_kind
            FROM pg_class c WHERE c.relname = idx[1] AND c.relnamespace = 'public'::regnamespace;

            IF NOT FOUND THEN
                IF phase = 'after' THEN
                    RAISE EXCEPTION '[after] Index public.% was not created', idx[1];
                END IF;
                pending_indexes := pending_indexes || idx[1];
            ELSIF found_kind <> 'i' THEN
                RAISE EXCEPTION '[%] public.% exists but is not an index', phase, idx[1];
            ELSE
                SELECT i.indrelid, pg_get_indexdef(i.indexrelid), i.indisvalid, i.indisready, i.indislive
                INTO found_table, found_def, found_valid, found_ready, found_live
                FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid
                WHERE c.relname = idx[1] AND c.relnamespace = 'public'::regnamespace;
                IF found_table IS DISTINCT FROM tbl::oid OR found_def IS DISTINCT FROM idx[2] THEN
                    RAISE EXCEPTION '[%] Index public.% is incompatible: %; expected: %', phase, idx[1], found_def, idx[2];
                END IF;
                IF NOT (found_valid AND found_ready AND found_live) THEN
                    RAISE EXCEPTION '[%] Index public.% is not operational (indisvalid %, indisready %, indislive %); rebuild it before applying the migration',
                        phase, idx[1], found_valid, found_ready, found_live;
                END IF;
            END IF;
        END LOOP;

        -- Apply the missing objects once, after every check has passed.
        IF phase = 'before' THEN
            FOREACH col SLICE 1 IN ARRAY expected_columns LOOP
                IF pending_columns @> ARRAY[col[1]] THEN
                    EXECUTE format('ALTER TABLE public.resources ADD COLUMN %I %s%s%s',
                        col[1], col[2],
                        CASE WHEN col[4] IS NOT NULL THEN ' DEFAULT ' || col[4] ELSE '' END,
                        CASE WHEN col[3] = 'true' THEN ' NOT NULL' ELSE '' END);
                    RAISE NOTICE 'Added column public.resources.%', col[1];
                ELSE
                    RAISE NOTICE 'Column public.resources.% already matches', col[1];
                END IF;
            END LOOP;
            FOREACH idx SLICE 1 IN ARRAY expected_indexes LOOP
                IF pending_indexes @> ARRAY[idx[1]] THEN
                    EXECUTE idx[2];
                    RAISE NOTICE 'Created index public.%', idx[1];
                ELSE
                    RAISE NOTICE 'Index public.% already matches', idx[1];
                END IF;
            END LOOP;
            pending_columns := ARRAY[]::text[];
            pending_indexes := ARRAY[]::text[];
        END IF;
    END LOOP;
END
$$;

COMMIT;
