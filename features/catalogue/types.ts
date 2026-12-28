// Catalogue types shared by the server data layer and the UI.
// Contract: docs/DATA_CONTRACT.md §4.4, §5.1 and §5.4 (PR #37).

import type { Resource } from "@/features/resources/resources";
import type { ServiceCategorySlug } from "@/features/services/services";

/**
 * Why a catalogue read could not produce a trustworthy result.
 * - not_configured: Supabase environment variables are missing or invalid.
 * - query_failed:   the request failed, returned an error, or threw.
 * - invalid_data:   a stored row broke the contract (for example an unknown
 *                   resource category or malformed sections JSON).
 */
export type UnavailableReason = "not_configured" | "query_failed" | "invalid_data";

/** A list read. `ok` means every published row was valid; `data` may legitimately be empty. */
export type CatalogueResult<T> =
  | { status: "ok"; data: T }
  | { status: "unavailable"; reason: UnavailableReason };

/** A single-item read. `not_found` covers both missing and unpublished items, deliberately indistinguishable. */
export type CatalogueItemResult<T> =
  | { status: "ok"; data: T }
  | { status: "not_found" }
  | { status: "unavailable"; reason: UnavailableReason };

/** Rich service copy that stays in code (features/services/services.ts), keyed by slug. */
export interface ServiceRichContent {
  introduction: string;
  audience: string;
  inclusions: readonly string[];
  benefits: readonly string[];
  outcome: string;
}

/** What service UI components receive. No database id. */
export interface CatalogueService {
  slug: string;
  /** services.title */
  name: string;
  /** services.description, or "" when NULL */
  summary: string;
  /** null when the stored category is NULL or not one of the three known categories */
  category: ServiceCategorySlug | null;
  /** From the static map; null for a service that exists only in the database */
  icon: string | null;
  /** From the static map; null for a service that exists only in the database (render no rich blocks) */
  detail: ServiceRichContent | null;
}

/** What resource UI components receive: the existing frontend Resource type. No database id. */
export type CatalogueResource = Resource;
