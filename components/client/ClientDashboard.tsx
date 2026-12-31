import Link from "next/link";
import {
  consultationStatusDisplay,
  enquiryStatusDisplay,
  formatCalendarDate,
  formatTimestamp,
  isOpenEnquiry,
  isUpcomingConsultation,
} from "@/features/client/format";
import type { ClientPortalData, ClientConsultation, ClientEnquiry, ClientSavedResource, PortalResult } from "@/features/client/types";
import { DemoDataNotice, PortalCard, StatusChip } from "./PortalUi";

// Client dashboard overview (W5, Utsab). Rendered inside ClientPortalShell on
// /client. app/client/page.tsx belongs to the auth PR (#21), so it should
// render <ClientDashboard data={await getClientPortalData()} /> once merged.
function okData<T>(result: PortalResult<T>, fallback: T): T {
  return result.status === "ok" ? result.data : fallback;
}

export default function ClientDashboard({ data }: { data: ClientPortalData }) {
  const enquiries = okData<ClientEnquiry[]>(data.enquiries, []);
  const consultations = okData<ClientConsultation[]>(data.consultations, []);
  const savedResources = okData<ClientSavedResource[]>(data.savedResources, []);

  const openEnquiries = enquiries.filter((e) => isOpenEnquiry(e.status));
  const upcoming = consultations
    .filter((c) => isUpcomingConsultation(c.status))
    .sort((a, b) => (a.preferredDate ?? "").localeCompare(b.preferredDate ?? ""));
  const latestEnquiry = [...enquiries].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const nextConsultation = upcoming[0];

  const stats = [
    {
      label: "Open enquiries",
      value: data.enquiries.status === "ok" ? openEnquiries.length : null,
      href: "/client/enquiries",
    },
    {
      label: "Upcoming consultations",
      value: data.consultations.status === "ok" ? upcoming.length : null,
      href: "/client/consultations",
    },
    {
      label: "Saved resources",
      value: data.savedResources.status === "ok" ? savedResources.length : null,
      href: "/client/saved-resources",
    },
  ];

  const someUnavailable =
    data.profile.status === "unavailable" ||
    data.enquiries.status === "unavailable" ||
    data.consultations.status === "unavailable" ||
    data.savedResources.status === "unavailable";

  return (
    <div className="flex flex-col gap-6">
      {data.source === "sample" ? <DemoDataNotice /> : null}
      {someUnavailable ? (
        <p role="status" className="rounded-fps-medium border border-[#efdcb4] bg-[#fbf2e3] px-4 py-3 text-sm/[22px] text-foreground">
          <strong className="font-semibold">Some account data is temporarily unavailable.</strong> Refresh the page or
          try again shortly.
        </p>
      ) : null}
      <ul className="grid gap-4 min-[600px]:grid-cols-3" aria-label="Summary">
        {stats.map((stat) => (
          <li key={stat.label}>
            <Link
              href={stat.href}
              className="flex h-full flex-col gap-1 rounded-fps-large border border-border bg-surface p-5 shadow-[0_6px_18px_rgba(15,36,56,0.06)] hover:border-brand-primary"
            >
              <span className="text-[32px]/[normal] font-bold text-brand-primary">
                {stat.value ?? "—"}
              </span>
              <span className="text-sm/[normal] font-semibold text-foreground">{stat.label}</span>
              {stat.value === null ? <span className="text-xs/[normal] text-muted">Unavailable</span> : null}
            </Link>
          </li>
        ))}
      </ul>

      <div className="grid gap-4 min-[1100px]:grid-cols-2">
        <PortalCard className="flex flex-col gap-3">
          <h2 className="text-lg/[normal] font-semibold text-foreground">Next consultation</h2>
          {data.consultations.status === "unavailable" ? (
            <p className="text-sm/[22px] text-muted">Consultation requests are temporarily unavailable.</p>
          ) : nextConsultation ? (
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
          {data.enquiries.status === "unavailable" ? (
            <p className="text-sm/[22px] text-muted">Enquiries are temporarily unavailable.</p>
          ) : latestEnquiry ? (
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
