import type { Metadata } from "next";
import { Suspense } from "react";
import EnquiriesList from "@/components/client/EnquiriesList";
import ClientPortalShell, { ClientPortalLoading } from "@/components/client/ClientPortalShell";
import { DemoDataNotice, UnavailableState } from "@/components/client/PortalUi";
import { requireUser } from "@/features/auth/session";
import { getClientPortalData } from "@/features/client/portalData";

export const metadata: Metadata = {
  title: "My Enquiries | Client Portal | The Future Path Studio",
  robots: { index: false },
};

// My Enquiries (W5, Utsab). Both the page and getClientPortalData() call
// requireUser() inside the Suspense boundary.
export default function ClientEnquiriesPage() {
  return (
    <ClientPortalShell title="My Enquiries" description="Track the enquiries you have sent us and their current status.">
      <Suspense fallback={<ClientPortalLoading label="Loading your enquiries…" />}>
        <EnquiriesContent />
      </Suspense>
    </ClientPortalShell>
  );
}

async function EnquiriesContent() {
  await requireUser();
  const data = await getClientPortalData();
  return (
    <>
      {data.source === "sample" ? <DemoDataNotice /> : null}
      {data.enquiries.status === "unavailable" ? (
        <UnavailableState what="Enquiries" />
      ) : (
        <EnquiriesList enquiries={data.enquiries.data} />
      )}
    </>
  );
}
