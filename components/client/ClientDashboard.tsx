import Link from "next/link";
import {
  consultationStatusDisplay,
  enquiryStatusDisplay,
  formatCalendarDate,
  formatTimestamp,
  isOpenEnquiry,
  isUpcomingConsultation,
} from "@/features/client/format";
import type { ClientPortalData } from "@/features/client/types";
import { PortalCard, StatusChip } from "./PortalUi";

// Client dashboard overview (W5, Utsab). Rendered inside ClientPortalShell on
// /client. app/client/page.tsx belongs to the auth PR (#21), so it should
// render <ClientDashboard data={await getClientPortalData()} /> once merged.
export default function ClientDashboard({ data }: { data: ClientPortalData }) {
  const openEnquiries = data.enquiries.filter((e) => isOpenEnquiry(e.status));
  const upcoming = data.consultations
    .filter((c) => isUpcomingConsultation(c.status))
    .sort((a, b) => (a.preferredDate ?? "").localeCompare(b.preferredDate ?? ""));
  const latestEnquiry = [...data.enquiries].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const nextConsultation = upcoming[0];

  const stats = [
    { label: "Open enquiries", value: openEnquiries.length, href: "/client/enquiries" },
    { label: "Upcoming consultations", value: upcoming.length, href: "/client/consultations" },
    { label: "Saved resources", value: data.savedResources.length, href: "/client/saved-resources" },
  ];

  return (
    <div className="flex flex-col gap-6">
      <ul className="grid gap-4 min-[600px]:grid-cols-3" aria-label="Summary">
        {stats.map((stat) => (
          <li key={stat.label}>
            <Link
              href={stat.href}
              className="flex h-full flex-col gap-1 rounded-fps-large border border-border bg-surface p-5 shadow-[0_6px_18px_rgba(15,36,56,0.06)] hover:border-brand-primary"
            >
              <span className="text-[32px]/[normal] font-bold text-brand-primary">{stat.value}</span>
              <span className="text-sm/[normal] font-semibold text-foreground">{stat.label}</span>
            </Link>
          </li>
        ))}
      </ul>

      <div className="grid gap-4 min-[1100px]:grid-cols-2">
        <PortalCard className="flex flex-col gap-3">
          <h2 className="text-lg/[normal] font-semibold text-foreground">Next consultation</h2>
          {nextConsultation ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm/[22px] font-semibold text-foreground">
                  {nextConsultation.serviceName ?? "General consultation"}
                </p>
                <StatusChip {...consultationStatusDisplay[nextConsultation.status]} />
              </div>
              <p className="text-sm/[22px] text-muted">
                {nextConsultation.preferredDate
                  ? formatCalendarDate(nextConsultation.preferredDate)
                  : "Date to be confirmed"}
              </p>
            </>
          ) : (
            <p className="text-sm/[22px] text-muted">You have no upcoming consultations.</p>
          )}
          <Link href="/book-consultation" className="mt-auto text-sm/[normal] font-semibold text-brand-primary hover:underline">
            Book a consultation →
          </Link>
        </PortalCard>

        <PortalCard className="flex flex-col gap-3">
          <h2 className="text-lg/[normal] font-semibold text-foreground">Latest enquiry</h2>
          {latestEnquiry ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 text-sm/[22px] font-semibold break-words text-foreground">{latestEnquiry.subject}</p>
                <StatusChip {...enquiryStatusDisplay[latestEnquiry.status]} />
              </div>
              <p className="text-sm/[22px] text-muted">Sent {formatTimestamp(latestEnquiry.createdAt)}</p>
            </>
          ) : (
            <p className="text-sm/[22px] text-muted">You haven’t sent any enquiries yet.</p>
          )}
          <Link href="/client/enquiries" className="mt-auto text-sm/[normal] font-semibold text-brand-primary hover:underline">
            View all enquiries →
          </Link>
        </PortalCard>
      </div>
    </div>
  );
}
