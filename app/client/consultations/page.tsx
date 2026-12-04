import type { Metadata } from "next";
import { Suspense } from "react";
import ConsultationsList from "@/components/client/ConsultationsList";
import ClientPortalShell, { ClientPortalLoading } from "@/components/client/ClientPortalShell";
import { getClientPortalData } from "@/features/client/portalData";

export const metadata: Metadata = {
  title: "My Consultations | Client Portal | The Future Path Studio",
  robots: { index: false },
};

// My Consultations (W5, Utsab). Protected by the auth proxy and requireUser() from PR #21;
// getClientPortalData() is where the signed-in user's data is loaded.
export default function ClientConsultationsPage() {
  return (
    <ClientPortalShell title="My Consultations" description="See your consultation requests and their status.">
      <Suspense fallback={<ClientPortalLoading label="Loading your consultations…" />}>
        <ConsultationsContent />
      </Suspense>
    </ClientPortalShell>
  );
}

async function ConsultationsContent() {
  const data = await getClientPortalData();
  return <ConsultationsList consultations={data.consultations} />;
}
