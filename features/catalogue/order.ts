// Deterministic catalogue order without a sort_order column
// (docs/DATA_CONTRACT.md §4.3): the existing items keep the order of the static
// files; anything else follows, by title (case-insensitive) and then slug.
// Plain code-point comparison is used so the order never depends on the
// server's locale data.

import { resources } from "@/features/resources/resources";
import { services } from "@/features/services/services";

export const SERVICE_ORDER: readonly string[] = services.map((service) => service.slug);
export const RESOURCE_ORDER: readonly string[] = resources.map((resource) => resource.slug);

function compareText(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Returns a new array; the input is not modified. */
export function sortByCatalogueOrder<T extends { slug: string }>(
  items: readonly T[],
  order: readonly string[],
  titleOf: (item: T) => string,
): T[] {
  const rank = new Map(order.map((slug, index) => [slug, index]));
  return [...items].sort((a, b) => {
    const rankA = rank.get(a.slug);
    const rankB = rank.get(b.slug);
    if (rankA !== undefined && rankB !== undefined) return rankA - rankB;
    if (rankA !== undefined) return -1;
    if (rankB !== undefined) return 1;
    return (
      compareText(titleOf(a).toLowerCase(), titleOf(b).toLowerCase()) ||
      compareText(a.slug, b.slug)
    );
  });
}
