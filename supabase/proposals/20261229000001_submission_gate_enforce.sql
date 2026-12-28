-- ===========================================================================
-- PROPOSED MIGRATION, PART B OF 2 — NOT APPLIED TO ANY HOSTED DATABASE.
-- Apply only after part A, after the gate key is provisioned in this database
-- and in the server environment, and after the app version that submits
-- through the RPCs is deployed. Otherwise every public submission fails.
-- Rollback: submission_gate_rollback.sql (restores the original policies).
--
-- Same policies as the initial schema, plus: the insert must happen in the
-- transaction that consumed a gate for the matching action. Direct REST
-- inserts are refused (42501); the RPCs from part A still work.
-- ===========================================================================

DROP POLICY IF EXISTS enquiries_insert_contact_or_resource ON public.enquiries;
CREATE POLICY enquiries_insert_contact_or_resource
ON public.enquiries FOR INSERT TO anon, authenticated
WITH CHECK (
    user_id IS NOT DISTINCT FROM (SELECT auth.uid())
    AND (
        (
            source = 'contact_page'
            AND resource_id IS NULL
            AND resource_slug IS NULL
            AND resource_title IS NULL
            AND (SELECT private.submission_gate_open('contact'))
        )
        OR
        (
            source = 'resource'
            AND (SELECT auth.uid()) IS NOT NULL
            AND resource_id IS NOT NULL
            AND resource_slug IS NOT NULL
            AND resource_title IS NOT NULL
            AND (SELECT private.submission_gate_open('resource_enquiry'))
        )
    )
);

DROP POLICY IF EXISTS consultation_requests_insert ON public.consultation_requests;
CREATE POLICY consultation_requests_insert
ON public.consultation_requests FOR INSERT TO anon, authenticated
WITH CHECK (
    user_id IS NOT DISTINCT FROM (SELECT auth.uid())
    AND (SELECT private.submission_gate_open('booking'))
);
