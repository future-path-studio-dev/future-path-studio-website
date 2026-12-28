// Validation and mapping of catalogue rows (docs/DATA_CONTRACT.md §4–5).
// Pure functions with no I/O, so the rules can be tested directly. Rows arrive as
// `unknown`: nothing from the database is trusted until it has been checked here.

import {
  resourceCategories,
  resourceTypes,
  type ResourceCategorySlug,
  type ResourceSection,
  type ResourceType,
} from "@/features/resources/resources";
import { serviceCategories, services, type ServiceCategorySlug } from "@/features/services/services";
import type { CatalogueResource, CatalogueService, ServiceRichContent } from "./types";

/** Columns read from the database. Explicit lists only; never select("*"). */
export const SERVICE_COLUMNS = "id, slug, title, description, category";
export const RESOURCE_COLUMNS =
  "id, slug, title, description, category, resource_type, meta, featured, sections, preview_slot";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The longest slug the schema allows (resources.slug is 1–200; services.slug 1–160).
const MAX_SLUG_LENGTH = 200;

/** True for a value that could be a stored catalogue slug. Anything else can never match a row. */
export function isCatalogueSlug(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_SLUG_LENGTH && SLUG_PATTERN.test(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/** A mapping outcome. `problem` is a short code that is safe to log. */
export type Mapped<T> = { ok: true; value: T } | { ok: false; problem: string };

function fail(problem: string): { ok: false; problem: string } {
  return { ok: false, problem };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function optionalText(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

// ---------------------------------------------------------------------------
// Sections JSON (§5.2)
// ---------------------------------------------------------------------------

const SECTION_LIMITS = { sections: 10, heading: 150, bullets: 20, bullet: 300, body: 2000 } as const;

/**
 * NULL → null. Otherwise an array of 1–10 sections, each with a non-empty
 * `heading` (≤150) and exactly one of `bullets` (1–20 non-empty strings, each
 * ≤300) or `body` (non-empty, ≤2000), and no other keys. Anything else is "invalid".
 */
export function parseSections(value: unknown): readonly ResourceSection[] | null | "invalid" {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length < 1 || value.length > SECTION_LIMITS.sections) return "invalid";

  const parsed: ResourceSection[] = [];
  for (const section of value) {
    if (!isRecord(section)) return "invalid";
    const keys = Object.keys(section).sort().join(",");
    if (!isText(section.heading, SECTION_LIMITS.heading)) return "invalid";

    if (keys === "bullets,heading") {
      const bullets = section.bullets;
      if (
        !Array.isArray(bullets) ||
        bullets.length < 1 ||
        bullets.length > SECTION_LIMITS.bullets ||
        !bullets.every((bullet) => isText(bullet, SECTION_LIMITS.bullet))
      ) {
        return "invalid";
      }
      parsed.push({ heading: section.heading, bullets: [...(bullets as string[])] });
    } else if (keys === "body,heading") {
      if (!isText(section.body, SECTION_LIMITS.body)) return "invalid";
      parsed.push({ heading: section.heading, body: section.body });
    } else {
      return "invalid";
    }
  }
  return parsed;
}

// ---------------------------------------------------------------------------
// Services (§4)
// ---------------------------------------------------------------------------

const serviceCategorySlugs: ReadonlySet<string> = new Set(serviceCategories.map((category) => category.slug));

// Static rich content keyed by slug. The database is authoritative for name,
// summary, category and publication; only the presentation copy comes from here.
const staticServiceContent: ReadonlyMap<string, { icon: string; detail: ServiceRichContent }> = new Map(
  services.map((service) => [
    service.slug,
    {
      icon: service.icon,
      detail: {
        introduction: service.introduction,
        audience: service.audience,
        inclusions: service.inclusions,
        benefits: service.benefits,
        outcome: service.outcome,
      },
    },
  ]),
);

export function mapServiceRow(row: unknown): Mapped<{ id: string; service: CatalogueService }> {
  if (!isRecord(row)) return fail("not_an_object");
  if (!isUuid(row.id)) return fail("invalid_id");
  if (!isCatalogueSlug(row.slug)) return fail("invalid_slug");
  if (!isText(row.title, 150)) return fail("invalid_title");
  if (!optionalText(row.description)) return fail("invalid_description");
  if (!optionalText(row.category)) return fail("invalid_category");

  // An unknown or NULL category is valid: the service is listed under "All" only (§4.2).
  const category =
    row.category !== null && serviceCategorySlugs.has(row.category) ? (row.category as ServiceCategorySlug) : null;
  const content = staticServiceContent.get(row.slug);

  return {
    ok: true,
    value: {
      id: row.id,
      service: {
        slug: row.slug,
        name: row.title,
        summary: row.description ?? "",
        category,
        icon: content?.icon ?? null,
        detail: content?.detail ?? null,
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Resources (§5.1)
// ---------------------------------------------------------------------------

const resourceCategorySlugs: ReadonlySet<string> = new Set(resourceCategories.map((category) => category.slug));
const resourceTypeKeys: ReadonlySet<string> = new Set(Object.keys(resourceTypes));

export function mapResourceRow(row: unknown): Mapped<{ id: string; resource: CatalogueResource }> {
  if (!isRecord(row)) return fail("not_an_object");
  if (!isUuid(row.id)) return fail("invalid_id");
  if (!isCatalogueSlug(row.slug)) return fail("invalid_slug");
  if (!isText(row.title, 200)) return fail("invalid_title");
  if (!optionalText(row.description)) return fail("invalid_description");
  if (typeof row.category !== "string" || !resourceCategorySlugs.has(row.category)) return fail("invalid_category");
  if (typeof row.resource_type !== "string" || !resourceTypeKeys.has(row.resource_type)) return fail("invalid_type");
  if (!optionalText(row.meta)) return fail("invalid_meta");
  if (typeof row.featured !== "boolean") return fail("invalid_featured");
  if (typeof row.preview_slot !== "boolean") return fail("invalid_preview_slot");
  const sections = parseSections(row.sections);
  if (sections === "invalid") return fail("invalid_sections");

  return {
    ok: true,
    value: {
      id: row.id,
      resource: {
        slug: row.slug,
        title: row.title,
        type: row.resource_type as ResourceType,
        meta: row.meta ?? "",
        category: row.category as ResourceCategorySlug,
        summary: row.description ?? "",
        featured: row.featured,
        sections,
        previewSlot: row.preview_slot,
      },
    },
  };
}
