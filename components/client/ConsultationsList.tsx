import {
  consultationStatusDisplay,
  formatCalendarDate,
  formatTimestamp,
  isUpcomingConsultation,
} from "@/features/client/format";
import type { ClientConsultation } from "@/features/client/types";
import { EmptyState, PortalCard, StatusChip } from "./PortalUi";

// My Consultations (W5, Utsab): upcoming (pending/confirmed) and past
// (completed/cancelled) requests.
export default function ConsultationsList({ consultations }: { consultations: ClientConsultation[] }) {
  if (consultations.length === 0) {
    return (
      <EmptyState
        title="No consultations yet"
        text="When you request a consultation, you can follow its status here."
        action={{ label: "Book a consultation", href: "/book-consultation" }}
      />
    );
  }

  const byDate = (a: ClientConsultation, b: ClientConsultation) =>
    (a.preferredDate ?? a.createdAt).localeCompare(b.preferredDate ?? b.createdAt);
  const upcoming = consultations.filter((c) => isUpcomingConsultation(c.status)).sort(byDate);
  const past = consultations.filter((c) => !isUpcomingConsultation(c.status)).sort((a, b) => byDate(b, a));

  return (
    <div className="flex flex-col gap-8">
      <ConsultationGroup heading="Upcoming" items={upcoming} emptyText="You have no upcoming consultations." />
      <ConsultationGroup heading="Past" items={past} emptyText="No past consultations." />
    </div>
  );
}

function ConsultationGroup({
  heading,
  items,
  emptyText,
}: {
  heading: string;
  items: ClientConsultation[];
  emptyText: string;
}) {
  const id = `consultations-${heading.toLowerCase()}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg/[normal] font-semibold text-foreground">
        {heading} <span className="font-normal text-muted">({items.length})</span>
      </h2>
      {items.length === 0 ? (
        <p className="text-sm/[22px] text-muted">{emptyText}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {items.map((consultation) => {
            const status = consultationStatusDisplay[consultation.status];
            return (
              <li key={consultation.id}>
                <PortalCard>
                  <article className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 flex-col gap-1">
                        <h3 className="text-base/[normal] font-semibold break-words text-foreground min-[600px]:text-lg/[normal]">
                          {consultation.serviceName ?? "General consultation"}
                        </h3>
                        <p className="text-xs/[normal] text-muted">Requested {formatTimestamp(consultation.createdAt)}</p>
                      </div>
                      <StatusChip label={status.label} tone={status.tone} />
                    </div>
                    <dl className="grid gap-1 text-sm/[22px] min-[600px]:grid-cols-[auto_1fr] min-[600px]:gap-x-4">
                      <dt className="font-semibold text-foreground">
                        {consultation.status === "confirmed" ? "Date" : "Preferred date"}
                      </dt>
                      <dd className="text-muted">
                        {consultation.preferredDate ? formatCalendarDate(consultation.preferredDate) : "Not specified"}
                      </dd>
                      {consultation.message ? (
                        <>
                          <dt className="font-semibold text-foreground">Your note</dt>
                          <dd className="break-words text-muted">{consultation.message}</dd>
                        </>
                      ) : null}
                    </dl>
                    {consultation.status === "pending" ? (
                      <p className="text-xs/[normal] text-muted">We’ll email you to confirm a time.</p>
                    ) : null}
                  </article>
                </PortalCard>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
