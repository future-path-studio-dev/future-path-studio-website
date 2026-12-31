import Link from "next/link";
import { formatTimestamp } from "@/features/client/format";
import type { ClientSavedResource } from "@/features/client/types";
import { getResourceCategory } from "@/features/resources/resources";
import { EmptyState, PortalCard } from "./PortalUi";
import RemoveSavedResourceButton from "./RemoveSavedResourceButton";

// Saved Resources (W5, Utsab). An unpublished resource is still listed as a
// neutral "no longer available" entry without its title, slug or category
// (RLS hides the embedded resource row from clients).
export default function SavedResourcesList({ resources }: { resources: ClientSavedResource[] }) {
  if (resources.length === 0) {
    return (
      <EmptyState
        title="No saved resources yet"
        text="Resources you save will appear here so you can find them again quickly."
        action={{ label: "Browse resources", href: "/resources" }}
      />
    );
  }

  const sorted = [...resources].sort((a, b) => b.savedAt.localeCompare(a.savedAt));

  return (
    <ul className="grid gap-4 min-[700px]:grid-cols-2" aria-label="Your saved resources">
      {sorted.map((resource) => {
        const available = resource.resourceSlug !== null && resource.title !== null;
        const categoryLabel = resource.category
          ? (getResourceCategory(resource.category)?.label ?? resource.category)
          : null;
        return (
          <li key={resource.id} className="flex">
            <PortalCard className="flex w-full flex-col gap-3">
              {available ? (
                <>
                  {categoryLabel ? (
                    <p className="text-xs/[normal] font-semibold tracking-[0.6px] text-brand-secondary uppercase">
                      {categoryLabel}
                    </p>
                  ) : null}
                  <h2 className="text-base/[normal] font-semibold break-words text-foreground min-[600px]:text-lg/[normal]">
                    {resource.title}
                  </h2>
                </>
              ) : (
                <h2 className="text-base/[normal] font-semibold break-words text-foreground min-[600px]:text-lg/[normal]">
                  This resource is no longer available
                </h2>
              )}
              <p className="text-xs/[normal] text-muted">Saved {formatTimestamp(resource.savedAt)}</p>
              {available ? (
                <div className="mt-auto flex flex-wrap items-start gap-3">
                  <Link
                    href={`/resources/${resource.resourceSlug}`}
                    className="inline-flex w-fit items-center rounded-fps-medium border border-brand-primary px-4 py-2.5 text-sm/[normal] font-semibold text-brand-primary hover:bg-alternate"
                  >
                    View resource<span className="sr-only">: {resource.title}</span>
                  </Link>
                  <RemoveSavedResourceButton savedId={resource.id} title={resource.title} />
                </div>
              ) : (
                <div className="mt-auto flex flex-col gap-2">
                  <p className="text-xs/[normal] text-muted">
                    It was unpublished or removed from the catalogue.
                  </p>
                  <RemoveSavedResourceButton savedId={resource.id} title={null} />
                </div>
              )}
            </PortalCard>
          </li>
        );
      })}
    </ul>
  );
}
