ALTER TABLE public.resources
ADD COLUMN IF NOT EXISTS meta TEXT,
ADD COLUMN IF NOT EXISTS featured BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS sections JSONB,
ADD COLUMN IF NOT EXISTS preview_slot BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS resources_published_created_at_idx
ON public.resources (created_at DESC)
WHERE is_published = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS resources_one_featured_idx
ON public.resources (featured)
WHERE featured = TRUE;
