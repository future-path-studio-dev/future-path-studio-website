import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { connection } from "next/server";
import { createIsolatedSupabaseClient } from "@/lib/supabase/server";
import {
  isCatalogueSlug,
  isUuid,
  mapResourceRow,
  mapServiceRow,
  RESOURCE_COLUMNS,
  SERVICE_COLUMNS,
  type Mapped,
} from "./mapping";
import { RESOURCE_ORDER, SERVICE_ORDER, sortByCatalogueOrder } from "./order";
import type {
  CatalogueItemResult,
  CatalogueResource,
  CatalogueResult,
  CatalogueService,
  UnavailableReason,
} from "./types";

// Public catalogue reads (docs/DATA_CONTRACT.md §5.4).
//
// - Published rows only: every query filters is_published = true explicitly, so
//   the result is the same for a visitor and for an administrator browsing the
//   public site (RLS would show an administrator unpublished rows).
// - Cookie-less client with the publishable key: no session, no service-role key.
// - Request-time and uncached: connection() keeps these reads out of every
//   prerender (the same rule as features/auth/session.ts), so a build never
//   bakes in catalogue data, a database error or a Date.now() read.
// - Honest results: a failure or an invalid stored row is "unavailable", never
//   an empty or shortened list, and never static or fictional records.
// - Logs carry a short code and, for invalid rows, the public slug only.

type Unavailable = { status: "unavailable"; reason: UnavailableReason };

const unavailable = (reason: UnavailableReason): Unavailable => ({ status: "unavailable", reason });

async function publicClient(): Promise<SupabaseClient | null> {
  await connection();
  return createIsolatedSupabaseClient();
}

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" && error.code) {
    return error.code;
  }
  return "unknown";
}

function logQueryFailure(area: string, error: unknown) {
  console.error(`Catalogue ${area} query failed`, errorCode(error));
}

function logThrown(area: string, error: unknown) {
  console.error(`Catalogue ${area} query threw`, error instanceof Error ? error.name : "unknown");
}

function logInvalidRow(area: string, problem: string, row: unknown) {
  const slug =
    typeof row === "object" && row !== null && "slug" in row && isCatalogueSlug(row.slug) ? row.slug : "(invalid slug)";
  console.error(`Catalogue ${area} row invalid`, problem, slug);
}

type ListSpec<T> = {
  area: "services" | "resources";
  columns: string;
  map: (row: unknown) => Mapped<T>;
};

async function readPublishedList<T>(spec: ListSpec<T>): Promise<CatalogueResult<T[]>> {
  const supabase = await publicClient();
  if (!supabase) return unavailable("not_configured");

  try {
    const { data, error } = await supabase.from(spec.area).select(spec.columns).eq("is_published", true);
    if (error || !Array.isArray(data)) {
      logQueryFailure(spec.area, error);
      return unavailable("query_failed");
    }

    const mapped: T[] = [];
    for (const row of data as unknown[]) {
      const result = spec.map(row);
      if (!result.ok) {
        // One bad row makes the whole list untrustworthy: never return a shorter
        // list as if it were complete.
        logInvalidRow(spec.area, result.problem, row);
        return unavailable("invalid_data");
      }
      mapped.push(result.value);
    }
    return { status: "ok", data: mapped };
  } catch (error) {
    logThrown(spec.area, error);
    return unavailable("query_failed");
  }
}

async function readPublishedItem<T>(spec: ListSpec<T>, slug: string): Promise<CatalogueItemResult<T>> {
  // A value that can never be a stored slug cannot match a row: answer exactly
  // as for a missing item, without a query.
  if (!isCatalogueSlug(slug)) return { status: "not_found" };

  const supabase = await publicClient();
  if (!supabase) return unavailable("not_configured");

  try {
    const { data, error } = await supabase
      .from(spec.area)
      .select(spec.columns)
      .eq("slug", slug)
      .eq("is_published", true)
      .maybeSingle();
    if (error) {
      logQueryFailure(spec.area, error);
      return unavailable("query_failed");
    }
    // Missing and unpublished are the same answer.
    if (data === null) return { status: "not_found" };

    const result = spec.map(data);
    if (!result.ok) {
      logInvalidRow(spec.area, result.problem, data);
      return unavailable("invalid_data");
    }
    return { status: "ok", data: result.value };
  } catch (error) {
    logThrown(spec.area, error);
    return unavailable("query_failed");
  }
}

const serviceSpec: ListSpec<CatalogueService> = {
  area: "services",
  columns: SERVICE_COLUMNS,
  map: (row) => {
    const result = mapServiceRow(row);
    return result.ok ? { ok: true, value: result.value.service } : result;
  },
};

const resourceSpec: ListSpec<CatalogueResource> = {
  area: "resources",
  columns: RESOURCE_COLUMNS,
  map: (row) => {
    const result = mapResourceRow(row);
    return result.ok ? { ok: true, value: result.value.resource } : result;
  },
};

/** Every published service, in catalogue order. */
export async function listPublishedServices(): Promise<CatalogueResult<CatalogueService[]>> {
  const result = await readPublishedList(serviceSpec);
  if (result.status !== "ok") return result;
  return { status: "ok", data: sortByCatalogueOrder(result.data, SERVICE_ORDER, (service) => service.name) };
}

/** One published service; `not_found` for a missing or unpublished slug. */
export function getPublishedService(slug: string): Promise<CatalogueItemResult<CatalogueService>> {
  return readPublishedItem(serviceSpec, slug);
}

/** Every published resource, in catalogue order. */
export async function listPublishedResources(): Promise<CatalogueResult<CatalogueResource[]>> {
  const result = await readPublishedList(resourceSpec);
  if (result.status !== "ok") return result;
  return { status: "ok", data: sortByCatalogueOrder(result.data, RESOURCE_ORDER, (resource) => resource.title) };
}

/** One published resource; `not_found` for a missing or unpublished slug. */
export function getPublishedResource(slug: string): Promise<CatalogueItemResult<CatalogueResource>> {
  return readPublishedItem(resourceSpec, slug);
}

// ---------------------------------------------------------------------------
// Server-side id resolution, for other server modules only (booking, resource
// enquiries, saved resources). Never pass the id to client components.
// Always resolve at the time of the write: these reads are never cached, so an
// item unpublished a moment ago is not resolved. The database triggers and RLS
// still re-check publication on the write itself.
// ---------------------------------------------------------------------------

const idSpec = (area: "services" | "resources"): ListSpec<string> => ({
  area,
  columns: "id",
  map: (row) =>
    typeof row === "object" && row !== null && "id" in row && isUuid(row.id)
      ? { ok: true, value: row.id }
      : { ok: false, problem: "invalid_id" },
});

/** The id of a published service, for consultation_requests.service_id. */
export function resolvePublishedServiceId(slug: string): Promise<CatalogueItemResult<string>> {
  return readPublishedItem(idSpec("services"), slug);
}

/** The id of a published resource, for saved_resources.resource_id. */
export function resolvePublishedResourceId(slug: string): Promise<CatalogueItemResult<string>> {
  return readPublishedItem(idSpec("resources"), slug);
}
