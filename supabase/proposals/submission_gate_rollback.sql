-- ===========================================================================
-- ROLLBACK FOR THE PROPOSED SUBMISSION GATE — NOT APPLIED ANYWHERE HOSTED.
-- Step 1 restores the initial-schema INSERT policies (direct inserts work
-- again; the RPCs keep working). Step 2, optional and only after the app no
-- longer calls the RPCs, removes part A's objects.
-- ===========================================================================

-- Step 1: undo part B.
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
        )
        OR
        (
            source = 'resource'
            AND (SELECT auth.uid()) IS NOT NULL
            AND resource_id IS NOT NULL
            AND resource_slug IS NOT NULL
            AND resource_title IS NOT NULL
        )
    )
);

DROP POLICY IF EXISTS consultation_requests_insert ON public.consultation_requests;
CREATE POLICY consultation_requests_insert
ON public.consultation_requests FOR INSERT TO anon, authenticated
WITH CHECK (user_id IS NOT DISTINCT FROM (SELECT auth.uid()));

-- Step 2 (optional): undo part A. Uncomment only when nothing calls the RPCs.
-- DROP FUNCTION IF EXISTS public.submit_contact_enquiry(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
-- DROP FUNCTION IF EXISTS public.submit_consultation_request(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, DATE, TEXT);
-- DROP FUNCTION IF EXISTS public.submit_resource_enquiry(TEXT, TEXT);
-- DROP FUNCTION IF EXISTS private.submission_gate_open(TEXT);
-- DROP FUNCTION IF EXISTS private.consume_submission_gate(TEXT, TEXT);
-- DROP TABLE IF EXISTS private.submission_gate_uses;
-- DROP TABLE IF EXISTS private.submission_gate_keys;
-- (Leave the "private" schema and pgcrypto in place if anything else uses them.)
