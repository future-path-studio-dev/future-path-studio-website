import { enquiryStatusDisplay, formatTimestamp } from "@/features/client/format";
import type { ClientEnquiry } from "@/features/client/types";
import { EmptyState, PortalCard, StatusChip } from "./PortalUi";

// My Enquiries (W5, Utsab). Newest first.
export default function EnquiriesList({ enquiries }: { enquiries: ClientEnquiry[] }) {
  if (enquiries.length === 0) {
    return (
      <EmptyState
        title="No enquiries yet"
        text="Enquiries you send from the Contact page or a resource page will appear here."
        action={{ label: "Contact us", href: "/contact" }}
      />
    );
  }

  const sorted = [...enquiries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <ul className="flex flex-col gap-4" aria-label="Your enquiries">
      {sorted.map((enquiry) => {
        const status = enquiryStatusDisplay[enquiry.status];
        return (
          <li key={enquiry.id}>
            <PortalCard>
              <article className="flex flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <h2 className="text-base/[normal] font-semibold break-words text-foreground min-[600px]:text-lg/[normal]">
                      {enquiry.subject}
                    </h2>
                    <p className="text-xs/[normal] text-muted">
                      Sent {formatTimestamp(enquiry.createdAt)} ·{" "}
                      {enquiry.source === "resource" && enquiry.resourceTitle
                        ? `About: ${enquiry.resourceTitle}`
                        : "Contact form"}
                    </p>
                  </div>
                  <StatusChip label={status.label} tone={status.tone} />
                </div>
                <p className="line-clamp-3 text-sm/[22px] break-words text-muted">{enquiry.message}</p>
              </article>
            </PortalCard>
          </li>
        );
      })}
    </ul>
  );
}
