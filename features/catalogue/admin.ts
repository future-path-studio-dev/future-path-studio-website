import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/features/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isCatalogueSlug } from "./mapping";
import {
  validateResourceInput,
  validateServiceInput,
  type FieldErrors,
  type ResourceField,
  type ResourceInput,
  type ServiceField,
  type ServiceInput,
} from "./adminValidation";

// Administrator catalogue management (W6-B1). Server-only data functions for
// the admin UI (Shahim): the UI calls these from its own Server Actions.
//
// - getCatalogueAdmin() calls requireAdmin() (database role check, S5) and
//   uses the administrator's cookie client, so RLS enforces admin access a
//   second time. No service-role key.
// - Explicit column lists only; pagination is bounded (pageSize ≤ 100).
// - Slugs are immutable after creation: pages, saved resources, enquiry
//   history and the static rich content are keyed by slug.
// - `featured` is changed only through public.set_featured_resource()
//   (atomic, proposed migration); unpublishing a resource clears it in the
//   same UPDATE.
// - A resource or service must be unpublished before it can be deleted:
//   deleting a resource also deletes every client's saved entry for it.
// - Results are returned, never thrown; logs carry error codes only.
// - Caching: the public reads are uncached (CATALOGUE_READ_HANDOFF.md §6), so
//   a change is visible on the next request. If caching is introduced, every
//   mutation below must also call updateTag() for the catalogue tags.

export type Page = { page: number; pageSize: number };
export type PageOf<T> = { rows: T[]; total: number };

export type AdminServiceRow = { slug: string; title: string; description: string | null; category: string | null; isPublished: boolean; createdAt: string };
export type AdminResourceRow = Omit<AdminServiceRow, "category"> & {
  category: string;
  resourceType: string | null;
  meta: string | null;
  sections: unknown;
  previewSlot: boolean;
  featured: boolean;
};

export type AdminResult<T, F extends string = never> =
  | { status: "ok"; data: T }
  | { status: "invalid"; errors: FieldErrors<F> }
  | { status: "not_found" }
  | { status: "slug_taken" }
  | { status: "must_unpublish" }
  | { status: "forbidden" }
  | { status: "unavailable" };

const SERVICE_COLUMNS = "slug, title, description, category, is_published, created_at";
const RESOURCE_COLUMNS = "slug, title, description, category, resource_type, meta, sections, preview_slot, featured, is_published, created_at";
export const MAX_PAGE_SIZE = 100;

type PgError = { code?: string } | null;

function failure(error: PgError, label: string): { status: "slug_taken" | "forbidden" | "unavailable" } {
  if (error?.code === "23505") return { status: "slug_taken" };
  if (error?.code === "42501") return { status: "forbidden" };
  // Code only: PostgREST messages and details can echo submitted values.
  console.error(`Catalogue admin: ${label} failed`, error?.code ?? "unknown");
  return { status: "unavailable" };
}

function bounded(page: Page): { from: number; to: number } | null {
  if (!Number.isInteger(page.page) || page.page < 1 || !Number.isInteger(page.pageSize) || page.pageSize < 1 || page.pageSize > MAX_PAGE_SIZE) return null;
  const from = (page.page - 1) * page.pageSize;
  return { from, to: from + page.pageSize - 1 };
}

function str(v: unknown): v is string {
  return typeof v === "string";
}
function strOrNull(v: unknown): v is string | null {
  return v === null || typeof v === "string";
}

function mapService(row: Record<string, unknown>): AdminServiceRow | null {
  if (!str(row.slug) || !str(row.title) || !strOrNull(row.description) || !strOrNull(row.category) || typeof row.is_published !== "boolean" || !str(row.created_at)) return null;
  return { slug: row.slug, title: row.title, description: row.description, category: row.category, isPublished: row.is_published, createdAt: row.created_at };
}

function mapResource(row: Record<string, unknown>): AdminResourceRow | null {
  const base = mapService(row);
  if (!base || !str(row.category) || !strOrNull(row.resource_type) || !strOrNull(row.meta)) return null;
  if (typeof row.preview_slot !== "boolean" || typeof row.featured !== "boolean") return null;
  return { ...base, category: row.category, resourceType: row.resource_type, meta: row.meta, sections: row.sections ?? null, previewSlot: row.preview_slot, featured: row.featured };
}

export function createCatalogueAdmin(supabase: SupabaseClient) {
  async function list<T>(table: "services" | "resources", columns: string, map: (r: Record<string, unknown>) => T | null, page: Page): Promise<AdminResult<PageOf<T>>> {
    const range = bounded(page);
    if (!range) return { status: "invalid", errors: {} };
    const { data, error, count } = await supabase
      .from(table)
      .select(columns, { count: "exact" })
      .order("created_at", { ascending: false })
      .order("slug", { ascending: true })
      .range(range.from, range.to);
    if (error || !Array.isArray(data) || typeof count !== "number") return failure(error, `list ${table}`);
    const rows = (data as unknown as Record<string, unknown>[]).map(map);
    if (rows.some((r) => r === null)) {
      console.error(`Catalogue admin: list ${table} returned an invalid row`);
      return { status: "unavailable" };
    }
    return { status: "ok", data: { rows: rows as T[], total: count } };
  }

  async function updateBySlug(table: "services" | "resources", slug: string, values: Record<string, unknown>, label: string): Promise<AdminResult<null>> {
    if (!isCatalogueSlug(slug)) return { status: "not_found" };
    const { data, error } = await supabase.from(table).update(values).eq("slug", slug).select("slug");
    if (error) return failure(error, label);
    return Array.isArray(data) && data.length === 1 ? { status: "ok", data: null } : { status: "not_found" };
  }

  async function deleteUnpublished(table: "services" | "resources", slug: string): Promise<AdminResult<null>> {
    if (!isCatalogueSlug(slug)) return { status: "not_found" };
    const { data, error } = await supabase.from(table).delete().eq("slug", slug).eq("is_published", false).select("slug");
    if (error) return failure(error, `delete ${table}`);
    if (Array.isArray(data) && data.length === 1) return { status: "ok", data: null };
    const { data: still, error: checkError } = await supabase.from(table).select("slug").eq("slug", slug).limit(1);
    if (checkError) return failure(checkError, `delete ${table}`);
    return Array.isArray(still) && still.length === 1 ? { status: "must_unpublish" } : { status: "not_found" };
  }

  return {
    listServices: (page: Page) => list("services", SERVICE_COLUMNS, mapService, page),
    listResources: (page: Page) => list("resources", RESOURCE_COLUMNS, mapResource, page),

    async createService(input: Partial<ServiceInput>): Promise<AdminResult<null, ServiceField>> {
      const v = validateServiceInput(input);
      if (!v.ok) return { status: "invalid", errors: v.errors };
      const { error } = await supabase.from("services").insert(v.value);
      return error ? failure(error, "create service") : { status: "ok", data: null };
    },

    /** Edits everything but the slug, which is immutable. */
    async updateService(slug: string, input: Omit<Partial<ServiceInput>, "slug">): Promise<AdminResult<null, ServiceField>> {
      const v = validateServiceInput({ ...input, slug });
      if (!v.ok) return { status: "invalid", errors: v.errors };
      const values: Record<string, unknown> = { ...v.value };
      delete values.slug;
      return updateBySlug("services", slug, values, "update service");
    },

    setServicePublished: (slug: string, published: boolean) => updateBySlug("services", slug, { is_published: published }, "publish service"),
    deleteService: (slug: string) => deleteUnpublished("services", slug),

    async createResource(input: Partial<ResourceInput>): Promise<AdminResult<null, ResourceField>> {
      const v = validateResourceInput(input);
      if (!v.ok) return { status: "invalid", errors: v.errors };
      const { error } = await supabase.from("resources").insert(v.value);
      return error ? failure(error, "create resource") : { status: "ok", data: null };
    },

    async updateResource(slug: string, input: Omit<Partial<ResourceInput>, "slug">): Promise<AdminResult<null, ResourceField>> {
      const v = validateResourceInput({ ...input, slug });
      if (!v.ok) return { status: "invalid", errors: v.errors };
      const values: Record<string, unknown> = { ...v.value };
      delete values.slug;
      if (!v.value.is_published) values.featured = false;
      return updateBySlug("resources", slug, values, "update resource");
    },

    /** Unpublishing also clears `featured` in the same UPDATE. */
    setResourcePublished: (slug: string, published: boolean) =>
      updateBySlug("resources", slug, published ? { is_published: true } : { is_published: false, featured: false }, "publish resource"),
    deleteResource: (slug: string) => deleteUnpublished("resources", slug),

    /** Atomic change through public.set_featured_resource(); null clears the featured resource. */
    async setFeaturedResource(slug: string | null): Promise<AdminResult<null>> {
      if (slug !== null && !isCatalogueSlug(slug)) return { status: "not_found" };
      const { data, error } = await supabase.rpc("set_featured_resource", { p_slug: slug });
      if (error) return failure(error, "set featured resource");
      if (data === "ok" || data === "cleared") return { status: "ok", data: null };
      if (data === "not_found") return { status: "not_found" };
      console.error("Catalogue admin: set featured resource returned an unexpected value");
      return { status: "unavailable" };
    },
  };
}

export type CatalogueAdmin = ReturnType<typeof createCatalogueAdmin>;

/** For the admin UI's Server Actions. Redirects non-admins (requireAdmin); null when Supabase is not configured. */
export async function getCatalogueAdmin(): Promise<CatalogueAdmin | null> {
  await requireAdmin();
  const supabase = await createSupabaseServerClient();
  return supabase ? createCatalogueAdmin(supabase) : null;
}
