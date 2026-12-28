import "server-only";

import { createIsolatedSupabaseClient } from "@/lib/supabase/server";
import { isCatalogueSlug } from "./mapping";

// Request-time existence check for catalogue detail routes, for proxy.ts.
//
// Why: with Cache Components the page's static shell starts a 200 response
// before any request-time code runs, so notFound() inside a page can only
// render the not-found UI with "noindex"; the status stays 200. Next.js 16
// documents Proxy as the place to return a request-time 404 (node_modules/next/
// dist/docs/01-app/02-guides/streaming.md, "The HTTP contract"). Proxy runs
// before rendering, so it can still choose the status.
//
// Contract:
//   null         not a catalogue detail path; the proxy does nothing
//   "published"  a published row with this slug exists; render the page
//   "missing"    no published row (unknown, unpublished or impossible slug);
//                the proxy answers 404
//   "unknown"    the database could not answer (not configured, error,
//                timeout); the proxy renders the page, which shows its own
//                unavailable state. Never turned into a 404, so an outage can
//                never make search engines drop real pages.
//
// The check is fast by design: one indexed lookup on the unique slug, only the
// slug column, no retries (postgrest-js would otherwise retry a network failure
// for about 7 seconds) and a hard timeout. It is not a security control: the
// page still reads through getPublishedResource()/getPublishedService(), and a
// record unpublished between the two reads still renders the not-found UI.

export type CatalogueArea = "resources" | "services";
export type CatalogueRouteCheck = "published" | "missing" | "unknown";

/** Proxy matcher entries for the catalogue detail routes. */
export const CATALOGUE_DETAIL_MATCHER = ["/resources/:slug", "/services/:slug"] as const;
export const CATALOGUE_CHECK_TIMEOUT_MS = 1500;

const DETAIL_PATH = /^\/(resources|services)\/([^/]+)\/?$/;

/** The area and raw slug of a catalogue detail path, or null for any other path. */
export function catalogueDetailTarget(pathname: string): { area: CatalogueArea; slug: string } | null {
  const match = DETAIL_PATH.exec(pathname);
  if (!match) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(match[2]);
  } catch {
    slug = "";
  }
  return { area: match[1] as CatalogueArea, slug };
}

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" && error.code) {
    return error.code;
  }
  return error instanceof Error ? error.name : "unknown";
}

export async function checkCatalogueRoute(pathname: string): Promise<CatalogueRouteCheck | null> {
  const target = catalogueDetailTarget(pathname);
  if (!target) return null;
  if (!isCatalogueSlug(target.slug)) return "missing";

  const supabase = createIsolatedSupabaseClient();
  if (!supabase) return "unknown";

  try {
    const { data, error } = await supabase
      .from(target.area)
      .select("slug")
      .eq("slug", target.slug)
      .eq("is_published", true)
      .limit(1)
      .retry(false)
      .abortSignal(AbortSignal.timeout(CATALOGUE_CHECK_TIMEOUT_MS));
    if (error) {
      console.error(`Catalogue ${target.area} route check failed`, errorCode(error));
      return "unknown";
    }
    if (!Array.isArray(data)) return "unknown";
    return data.length > 0 ? "published" : "missing";
  } catch (error) {
    console.error(`Catalogue ${target.area} route check threw`, errorCode(error));
    return "unknown";
  }
}
