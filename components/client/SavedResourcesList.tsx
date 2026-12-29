import Link from "next/link";
import { formatTimestamp } from "@/features/client/format";
import type { ClientSavedResource } from "@/features/client/types";
import { EmptyState, PortalCard } from "./PortalUi";

// Saved Resources (W5, Utsab). Saving and removing is backend work (Binaya,
// W5 "Implement saved-resource functionality"); this page lists them.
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
      {sorted.map((resource) => (
        <li key={resource.id} className="flex">
          <PortalCard className="flex w-full flex-col gap-3">
            <p className="text-xs/[normal] font-semibold tracking-[0.6px] text-brand-secondary uppercase">
              {resource.category}
            </p>
            <h2 className="text-base/[normal] font-semibold break-words text-foreground min-[600px]:text-lg/[normal]">
              {resource.title}
            </h2>
            <p className="text-xs/[normal] text-muted">Saved {formatTimestamp(resource.savedAt)}</p>
            <Link
              href={`/resources/${resource.resourceSlug}`}
              className="mt-auto inline-flex w-fit items-center rounded-fps-medium border border-brand-primary px-4 py-2.5 text-sm/[normal] font-semibold text-brand-primary hover:bg-alternate"
            >
              View resource<span className="sr-only">: {resource.title}</span>
            </Link>
          </PortalCard>
        </li>
      ))}
    </ul>
  );
}
