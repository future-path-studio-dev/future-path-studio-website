import type { Metadata } from "next";
import { Suspense } from "react";
import EnquiriesList from "@/components/client/EnquiriesList";
import ClientPortalShell, { ClientPortalLoading } from "@/components/client/ClientPortalShell";
import { getClientPortalData } from "@/features/client/portalData";

export const metadata: Metadata = {
  title: "My Enquiries | Client Portal | The Future Path Studio",
  robots: { index: false },
};

// My Enquiries (W5, Utsab). Protected by the auth proxy and requireUser() from PR #21;
// getClientPortalData() is where the signed-in user's data is loaded.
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
  const data = await getClientPortalData();
  return <EnquiriesList enquiries={data.enquiries} />;
}
