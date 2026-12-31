-- ===========================================================================
-- EMERGENCY ROLLBACK for 20261229000000_submission_gate.sql: CLOSE, never reopen.
--
-- Use only if the gate itself misbehaves (for example every legitimate
-- submission is refused because of a defect in the gate functions), with the
-- approver's written go-ahead. Run as the database owner (postgres).
--
-- It removes the public INSERT policies on enquiries and
-- consultation_requests. With no permissive INSERT policy, RLS refuses every
-- insert by anon and authenticated: direct REST/GraphQL inserts AND the
-- submit_* RPCs. Public forms then show "could not be sent" (fail closed)
-- until a corrected migration is applied. Admin reads/updates, client reads
-- and all other tables are unaffected.
--
-- It deliberately does NOT restore the initial-schema policies: that would
-- silently reopen unrestricted public writes. Reopening direct writes needs
-- its own reviewed migration and written approval; none is provided.
--
-- Rolling back only the application (an older deployment that inserts
-- directly) is also safe: the gate stays enforced and those inserts are
-- refused.
-- ===========================================================================

BEGIN;

DROP POLICY IF EXISTS enquiries_insert_contact_or_resource ON public.enquiries;
DROP POLICY IF EXISTS consultation_requests_insert ON public.consultation_requests;

-- Postcondition: no INSERT policy for anon/authenticated remains.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('enquiries', 'consultation_requests')
          AND cmd IN ('INSERT', 'ALL')
          AND (roles && ARRAY['anon', 'authenticated', 'public']::name[])
    ) THEN
        RAISE EXCEPTION 'Rollback aborted: an INSERT policy for public roles still exists';
    END IF;
END $$;

COMMIT;

-- The gate objects (private schema, keys, RPCs) are left in place: they are
-- harmless without the policies and are needed for the corrected re-apply.
