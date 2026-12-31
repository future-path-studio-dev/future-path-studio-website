-- Featured-resource update order: why the single UPDATE in the earlier
-- DATA_CONTRACT.md §10 draft is unsafe, and what is safe instead.
--
-- Self-contained: it uses a TEMPORARY table with the same partial unique
-- index as public.resources (resources_one_featured_idx), inside a
-- transaction that is rolled back. It reads and writes no real table.
-- Run it only against a disposable local database:
--
--   psql "<local disposable database>" -v ON_ERROR_STOP=1 -f supabase/verification/featured_update_order.test.sql
--
-- Expected output: four "PASS" notices and no "FAIL". Checks 1 and 2 also
-- print whether the target row is stored before the featured row (ctid order).
--
-- Background: PostgreSQL checks a non-deferrable unique index row by row as
-- each row is updated, not at the end of the statement. When the row that
-- becomes featured is stored BEFORE the row that stops being featured, the
-- statement sees two featured rows for a moment and raises unique_violation.
-- Whether it fails therefore depends on physical row order, which the
-- application cannot control (updates and VACUUM move rows).

BEGIN;

CREATE TEMPORARY TABLE featured_probe (
    slug     text PRIMARY KEY,
    title    text NOT NULL,
    featured boolean NOT NULL DEFAULT false
) ON COMMIT DROP;
CREATE UNIQUE INDEX featured_probe_one_featured_idx
    ON featured_probe (featured) WHERE featured = true;

INSERT INTO featured_probe (slug, title) VALUES ('a', 'A'), ('b', 'B'), ('c', 'C');

DO $$
DECLARE
    failed boolean;
    target_before_featured boolean;
BEGIN
    -- Every UPDATE writes a new row version, normally after the existing ones.
    -- So the resource that was featured most recently is usually stored LAST,
    -- and any older resource is stored before it.

    -- 1. Feature 'c', then try to move the flag to 'a' in one statement.
    UPDATE featured_probe SET featured = true WHERE slug = 'c';
    SELECT (SELECT ctid FROM featured_probe WHERE slug = 'a') < (SELECT ctid FROM featured_probe WHERE slug = 'c')
      INTO target_before_featured;
    BEGIN
        UPDATE featured_probe SET featured = (slug = 'a') WHERE featured OR slug = 'a';
        failed := false;
    EXCEPTION WHEN unique_violation THEN failed := true;
    END;
    RAISE NOTICE '% 1 single UPDATE c -> a raises unique_violation when a is stored before c (stored before: %)',
        CASE WHEN failed AND target_before_featured THEN 'PASS' ELSE 'FAIL' END, target_before_featured;

    -- 2. Edit 'a' (any change, e.g. its title): its new version is now stored
    --    after 'c', and the SAME statement succeeds. The outcome depends on
    --    which row was written last, which the application does not control.
    UPDATE featured_probe SET title = 'A (edited)' WHERE slug = 'a';
    SELECT (SELECT ctid FROM featured_probe WHERE slug = 'a') < (SELECT ctid FROM featured_probe WHERE slug = 'c')
      INTO target_before_featured;
    BEGIN
        UPDATE featured_probe SET featured = (slug = 'a') WHERE featured OR slug = 'a';
        failed := false;
    EXCEPTION WHEN unique_violation THEN failed := true;
    END;
    RAISE NOTICE '% 2 the same single UPDATE succeeds once a is stored after c (stored before: %)',
        CASE WHEN NOT failed AND NOT target_before_featured THEN 'PASS' ELSE 'FAIL' END, target_before_featured;

    -- 3. Clear-then-set (two statements, one transaction) works in any order.
    --    This is what public.set_featured_resource() does, under a
    --    transaction-scoped advisory lock so two admins cannot interleave.
    --    'b' is stored before 'a' here, the order that breaks the single UPDATE.
    UPDATE featured_probe SET featured = false WHERE featured AND slug <> 'b';
    UPDATE featured_probe SET featured = true WHERE slug = 'b';
    RAISE NOTICE '% 3 clear-then-set a -> b succeeds',
        CASE WHEN (SELECT array_agg(slug) FROM featured_probe WHERE featured) = ARRAY['b'] THEN 'PASS' ELSE 'FAIL' END;

    -- 4. The index still forbids two featured rows.
    BEGIN
        UPDATE featured_probe SET featured = true WHERE slug = 'c';
        failed := false;
    EXCEPTION WHEN unique_violation THEN failed := true;
    END;
    RAISE NOTICE '% 4 a second featured row is still rejected by the index',
        CASE WHEN failed THEN 'PASS' ELSE 'FAIL' END;
END $$;

ROLLBACK;
