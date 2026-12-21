-- The Future Path Studio
-- Development catalogue seed (W5-B2). NOT a migration; never run automatically.
--
-- CONTENT STATUS: candidate development content, AWAITING CLIENT CONFIRMATION.
-- The six service names and the service/resource categories are in the
-- client's plan; all descriptive copy below (summaries, meta, sections) comes
-- from the approved Figma design but has no written client sign-off. Matching
-- the current website does not prove approval. See docs/DATA_CONTRACT.md.
-- Copy is generated from features/services/services.ts and
-- features/resources/resources.ts (origin/develop 9d484c3), not retyped.
--
-- Target: a local disposable database, or future-path-studio-dev ONLY with
-- explicit approval. Never production. Requires migration
-- 20261221000000_reconcile_resource_content_fields.
--
-- Insert-only:
--   * a slug that already exists is skipped; its id, values, timestamps,
--     publication and featured state are never changed (no UPDATE, no
--     republishing). Every difference between an existing row and the
--     candidate content is REPORTED (NOTICE), field by field, and left as is;
--   * running it again inserts nothing;
--   * if another resource is already featured while the featured seed
--     resource does not exist yet, the seed stops with an error and inserts
--     NOTHING, instead of silently dropping the featured flag.

BEGIN;

-- Candidate content (temporary tables, dropped at COMMIT or ROLLBACK).
CREATE TEMPORARY TABLE seed_services (
    slug text PRIMARY KEY, title text NOT NULL, description text, category text
) ON COMMIT DROP;
CREATE TEMPORARY TABLE seed_resources (
    slug text PRIMARY KEY, title text NOT NULL, description text, category text NOT NULL,
    resource_type text, meta text, featured boolean NOT NULL, sections jsonb, preview_slot boolean NOT NULL
) ON COMMIT DROP;

INSERT INTO seed_services (slug, title, description, category) VALUES
    ('rto-compliance-consulting', 'RTO Compliance Consulting', 'Plain-English compliance support covering audit preparation, internal audits, rectification and continuous improvement.', 'compliance-quality'),
    ('validation-moderation-reviews', 'Validation, Moderation, Reviews & Mapping Gaps', 'Validation, moderation and assessment tool review that strengthens consistency and evidence quality.', 'compliance-quality'),
    ('tas-development', 'Training & Assessment Strategy (TAS) Development', 'Contextualised TAS development covering delivery structure, assessment sequencing and resource mapping.', 'training-systems-resources'),
    ('llnd-support-resources', 'LLND Support Resources', 'Accessible, learner-friendly materials supporting diverse language, literacy, numeracy and digital needs.', 'training-systems-resources'),
    ('business-advisory', 'Business Advisory for Training Organisations', 'Strategic planning, risk management and operational improvement for training organisations.', 'capability-advisory'),
    ('professional-development', 'Professional Development & Staff Capability', 'Capability support for trainers, assessors and compliance staff through coaching and workshops.', 'capability-advisory');

INSERT INTO seed_resources (slug, title, description, category, resource_type, meta, featured, sections, preview_slot) VALUES
    ('compliance-starter-kits-for-new-rtos', 'Compliance Starter Kits for New RTOs', 'A practical starter kit covering the core systems, documents and processes a new or emerging RTO needs to put in place.', 'compliance', 'toolkit', 'For new RTOs', TRUE, '[{"heading":"What the kit covers","bullets":["Core compliance documents and templates","Internal audit and continuous improvement basics","Preparing and organising evidence for audit","Where to seek further support"]},{"heading":"Who it is for","body":"New and emerging RTOs setting up their systems, and established providers rebuilding their compliance documentation."},{"heading":"How to access it","body":"Scope is tailored to each organisation. Send an enquiry and we will confirm what is included and how it would work for you."}]'::jsonb, FALSE),
    ('llnd-support-resources', 'LLND Support Resources', 'Accessible, learner-friendly materials supporting diverse language, literacy, numeracy and digital needs.', 'llnd', 'resources', 'Learner materials', FALSE, NULL::jsonb, FALSE),
    ('llnd-digital-companion-packs', 'LLND Digital Companion Packs', 'Digital companion tools that sit alongside your LLND materials to support learners with varied needs.', 'llnd', 'pack', 'Digital tools', FALSE, NULL::jsonb, FALSE),
    ('tas-templates', 'TAS Templates', 'Training and Assessment Strategy templates you can contextualise to your qualifications and delivery.', 'tas-assessment', 'template', 'Contextualisable', FALSE, NULL::jsonb, FALSE),
    ('tas-assessment-bundle-packages', 'TAS + Assessment Bundle Packages', 'TAS templates bundled with matching assessment materials for a consistent, mapped delivery package.', 'tas-assessment', 'toolkit', 'TAS + assessment', FALSE, NULL::jsonb, FALSE),
    ('tae-tutor-support-program', 'TAE Tutor Support Program', 'Structured tutor support for trainers and assessors working through the TAE.', 'staff-capability', 'program', 'For TAE learners', FALSE, '[{"heading":"What the program covers","bullets":["Guided support through TAE units","Assessment practice and validation","Compliance responsibilities for trainers and assessors","Building confidence in learner support"]},{"heading":"Who it is for","body":"Trainers and assessors new to the TAE, and RTOs supporting staff through their qualification."},{"heading":"How to access it","body":"Scope is tailored to each organisation. Send an enquiry and we will confirm what is included and how it would work for you."}]'::jsonb, TRUE),
    ('trainer-capability-resources', 'Trainer Capability Resources', 'Professional development resources supporting assessment practice, validation and compliance responsibilities.', 'staff-capability', 'resources', 'For trainers', FALSE, NULL::jsonb, FALSE);

DO $$
DECLARE
    featured_slug CONSTANT text := 'compliance-starter-kits-for-new-rtos';
    other_featured text;
    diff record;
    inserted bigint;
    candidates bigint;
BEGIN
    -- 1. Featured-resource conflict check (before anything is written).
    IF NOT EXISTS (SELECT 1 FROM public.resources WHERE slug = featured_slug) THEN
        SELECT slug INTO other_featured FROM public.resources WHERE featured LIMIT 1;
        IF other_featured IS NOT NULL THEN
            RAISE EXCEPTION 'Featured conflict: % is already featured, and the seed would feature %. Nothing was inserted; resolve the featured resource first.',
                other_featured, featured_slug;
        END IF;
    END IF;

    -- 2. Report existing rows that differ from the candidate content (left unchanged).
    FOR diff IN
        SELECT c.slug, concat_ws(', ',
            CASE WHEN s.title IS DISTINCT FROM c.title THEN 'title' END,
            CASE WHEN s.description IS DISTINCT FROM c.description THEN 'description' END,
            CASE WHEN s.category IS DISTINCT FROM c.category THEN 'category' END,
            CASE WHEN NOT s.is_published THEN 'is_published (existing: unpublished)' END) AS fields
        FROM seed_services c JOIN public.services s ON s.slug = c.slug
        ORDER BY c.slug
    LOOP
        IF diff.fields <> '' THEN
            RAISE NOTICE 'service % exists and differs from the candidate seed in: % (left unchanged)', diff.slug, diff.fields;
        END IF;
    END LOOP;
    FOR diff IN
        SELECT c.slug, concat_ws(', ',
            CASE WHEN r.title IS DISTINCT FROM c.title THEN 'title' END,
            CASE WHEN r.description IS DISTINCT FROM c.description THEN 'description' END,
            CASE WHEN r.category IS DISTINCT FROM c.category THEN 'category' END,
            CASE WHEN r.resource_type IS DISTINCT FROM c.resource_type THEN 'resource_type' END,
            CASE WHEN r.meta IS DISTINCT FROM c.meta THEN 'meta' END,
            CASE WHEN r.featured IS DISTINCT FROM c.featured THEN 'featured' END,
            CASE WHEN r.sections IS DISTINCT FROM c.sections THEN 'sections' END,
            CASE WHEN r.preview_slot IS DISTINCT FROM c.preview_slot THEN 'preview_slot' END,
            CASE WHEN NOT r.is_published THEN 'is_published (existing: unpublished)' END) AS fields
        FROM seed_resources c JOIN public.resources r ON r.slug = c.slug
        ORDER BY c.slug
    LOOP
        IF diff.fields <> '' THEN
            RAISE NOTICE 'resource % exists and differs from the candidate seed in: % (left unchanged)', diff.slug, diff.fields;
        END IF;
    END LOOP;

    -- 3. Insert only the slugs that do not exist yet.
    SELECT count(*) INTO candidates FROM seed_services;
    INSERT INTO public.services (slug, title, description, category, is_published)
    SELECT slug, title, description, category, TRUE FROM seed_services
    ON CONFLICT (slug) DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    RAISE NOTICE 'services: % inserted, % already present (unchanged)', inserted, candidates - inserted;

    SELECT count(*) INTO candidates FROM seed_resources;
    INSERT INTO public.resources (slug, title, description, category, resource_type, meta, featured, sections, preview_slot, is_published)
    SELECT slug, title, description, category, resource_type, meta, featured, sections, preview_slot, TRUE FROM seed_resources
    ON CONFLICT (slug) DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    RAISE NOTICE 'resources: % inserted, % already present (unchanged)', inserted, candidates - inserted;
END
$$;

COMMIT;
