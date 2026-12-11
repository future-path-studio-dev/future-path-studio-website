INSERT INTO public.resources (
  title,
  slug,
  description,
  category,
  resource_type,
  is_published,
  meta,
  featured,
  sections,
  preview_slot
)
VALUES
(
  'Compliance Starter Kits for New RTOs',
  'compliance-starter-kits-for-new-rtos',
  'A practical starter kit covering the core systems, documents and processes a new or emerging RTO needs to put in place.',
  'compliance',
  'toolkit',
  TRUE,
  'For new RTOs',
  TRUE,
  '[
    {
      "heading": "What the kit covers",
      "bullets": [
        "Core compliance documents and templates",
        "Internal audit and continuous improvement basics",
        "Preparing and organising evidence for audit",
        "Where to seek further support"
      ]
    },
    {
      "heading": "Who it is for",
      "body": "New and emerging RTOs setting up their systems, and established providers rebuilding their compliance documentation."
    },
    {
      "heading": "How to access it",
      "body": "Scope is tailored to each organisation. Send an enquiry and we will confirm what is included and how it would work for you."
    }
  ]'::jsonb,
  FALSE
),
(
  'LLND Support Resources',
  'llnd-support-resources',
  'Accessible, learner-friendly materials supporting diverse language, literacy, numeracy and digital needs.',
  'llnd',
  'resources',
  TRUE,
  'Learner materials',
  FALSE,
  NULL,
  FALSE
),
(
  'LLND Digital Companion Packs',
  'llnd-digital-companion-packs',
  'Digital companion tools that sit alongside your LLND materials to support learners with varied needs.',
  'llnd',
  'pack',
  TRUE,
  'Digital tools',
  FALSE,
  NULL,
  FALSE
),
(
  'TAS Templates',
  'tas-templates',
  'Training and Assessment Strategy templates you can contextualise to your qualifications and delivery.',
  'tas-assessment',
  'template',
  TRUE,
  'Contextualisable',
  FALSE,
  NULL,
  FALSE
),
(
  'TAS + Assessment Bundle Packages',
  'tas-assessment-bundle-packages',
  'TAS templates bundled with matching assessment materials for a consistent, mapped delivery package.',
  'tas-assessment',
  'toolkit',
  TRUE,
  'TAS + assessment',
  FALSE,
  NULL,
  FALSE
),
(
  'TAE Tutor Support Program',
  'tae-tutor-support-program',
  'Structured tutor support for trainers and assessors working through the TAE.',
  'staff-capability',
  'program',
  TRUE,
  'For TAE learners',
  FALSE,
  '[
    {
      "heading": "What the program covers",
      "bullets": [
        "Guided support through TAE units",
        "Assessment practice and validation",
        "Compliance responsibilities for trainers and assessors",
        "Building confidence in learner support"
      ]
    },
    {
      "heading": "Who it is for",
      "body": "Trainers and assessors new to the TAE, and RTOs supporting staff through their qualification."
    },
    {
      "heading": "How to access it",
      "body": "Scope is tailored to each organisation. Send an enquiry and we will confirm what is included and how it would work for you."
    }
  ]'::jsonb,
  TRUE
),
(
  'Trainer Capability Resources',
  'trainer-capability-resources',
  'Professional development resources supporting assessment practice, validation and compliance responsibilities.',
  'staff-capability',
  'resources',
  TRUE,
  'For trainers',
  FALSE,
  NULL,
  FALSE
)
ON CONFLICT (slug) DO UPDATE SET
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  category = EXCLUDED.category,
  resource_type = EXCLUDED.resource_type,
  is_published = EXCLUDED.is_published,
  meta = EXCLUDED.meta,
  featured = EXCLUDED.featured,
  sections = EXCLUDED.sections,
  preview_slot = EXCLUDED.preview_slot;
