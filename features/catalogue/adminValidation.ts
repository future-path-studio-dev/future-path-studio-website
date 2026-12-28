// Validation of administrator catalogue input (W6-B1, DATA_CONTRACT.md §10).
// Pure functions, no I/O.
//
// The rules deliberately match what the public read layer accepts
// (mapping.ts: mapServiceRow / mapResourceRow). The public lists are
// all-or-nothing — one invalid stored row makes the whole list "unavailable"
// — so an administrator must never be able to save a row the public site
// would reject. tests/unit/catalogue/adminValidation.test.ts checks that every
// accepted input maps successfully.

import { resourceCategories, resourceTypes, type ResourceSection } from "@/features/resources/resources";
import { serviceCategories } from "@/features/services/services";
import { isCatalogueSlug, parseSections } from "./mapping";

export type FieldErrors<F extends string> = Partial<Record<F, string>>;
export type Validated<T, F extends string> = { ok: true; value: T } | { ok: false; errors: FieldErrors<F> };

export const DESCRIPTION_MAX = 2000;
export const META_MAX = 100;

export type ServiceField = "slug" | "title" | "description" | "category" | "isPublished";
export type ServiceInput = { slug: string; title: string; description: string | null; category: string | null; isPublished: boolean };
/** Columns written for a service; never id, created_at or anything else. */
export type ServiceRow = { slug: string; title: string; description: string | null; category: string | null; is_published: boolean };

export type ResourceField = ServiceField | "resourceType" | "meta" | "sections" | "previewSlot";
export type ResourceInput = ServiceInput & {
  category: string;
  resourceType: string;
  meta: string | null;
  sections: unknown;
  previewSlot: boolean;
};
/** Columns written for a resource. `featured` is never written here: use set_featured_resource. */
export type ResourceRow = ServiceRow & {
  category: string;
  resource_type: string;
  meta: string | null;
  sections: readonly ResourceSection[] | null;
  preview_slot: boolean;
};

const serviceCategorySlugs: ReadonlySet<string> = new Set(serviceCategories.map((c) => c.slug));
const resourceCategorySlugs: ReadonlySet<string> = new Set(resourceCategories.map((c) => c.slug));
const resourceTypeKeys: ReadonlySet<string> = new Set(Object.keys(resourceTypes));

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function optional(value: unknown): string | null {
  const t = text(value);
  return t === "" ? null : t;
}

export function validateServiceInput(input: Partial<Record<keyof ServiceInput, unknown>>): Validated<ServiceRow, ServiceField> {
  const errors: FieldErrors<ServiceField> = {};
  const slug = text(input.slug);
  const title = text(input.title);
  const description = optional(input.description);
  const category = optional(input.category);

  if (!isCatalogueSlug(slug) || slug.length > 160) errors.slug = "Use lower-case letters, numbers and single hyphens (up to 160 characters).";
  if (title.length < 1 || title.length > 150) errors.title = "Enter a title of up to 150 characters.";
  if (description !== null && description.length > DESCRIPTION_MAX) errors.description = `Keep the description to ${DESCRIPTION_MAX} characters.`;
  if (category !== null && !serviceCategorySlugs.has(category)) errors.category = "Choose one of the service categories.";
  if (typeof input.isPublished !== "boolean") errors.isPublished = "Choose whether the service is published.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { slug, title, description, category, is_published: input.isPublished as boolean } };
}

export function validateResourceInput(input: Partial<Record<keyof ResourceInput, unknown>>): Validated<ResourceRow, ResourceField> {
  const errors: FieldErrors<ResourceField> = {};
  const slug = text(input.slug);
  const title = text(input.title);
  const description = optional(input.description);
  const category = text(input.category);
  const resourceType = text(input.resourceType);
  const meta = optional(input.meta);
  const sections = input.sections === undefined || input.sections === "" ? null : parseSections(input.sections);

  if (!isCatalogueSlug(slug)) errors.slug = "Use lower-case letters, numbers and single hyphens (up to 200 characters).";
  if (title.length < 1 || title.length > 200) errors.title = "Enter a title of up to 200 characters.";
  if (description !== null && description.length > DESCRIPTION_MAX) errors.description = `Keep the description to ${DESCRIPTION_MAX} characters.`;
  if (!resourceCategorySlugs.has(category)) errors.category = "Choose one of the resource categories.";
  if (!resourceTypeKeys.has(resourceType)) errors.resourceType = "Choose a resource type.";
  if (meta !== null && meta.length > META_MAX) errors.meta = `Keep the card label to ${META_MAX} characters.`;
  if (sections === "invalid") {
    errors.sections = "Each section needs a heading and either 1–20 bullet points or a paragraph (up to 10 sections).";
  }
  if (typeof input.isPublished !== "boolean") errors.isPublished = "Choose whether the resource is published.";
  if (typeof input.previewSlot !== "boolean") errors.previewSlot = "Choose whether the resource has a preview slot.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      slug,
      title,
      description,
      category,
      resource_type: resourceType,
      meta,
      sections: sections as readonly ResourceSection[] | null,
      preview_slot: input.previewSlot as boolean,
      is_published: input.isPublished as boolean,
    },
  };
}
