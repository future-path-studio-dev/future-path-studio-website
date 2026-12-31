import type { Metadata } from "next";
import { Suspense } from "react";
import ConsultationsList from "@/components/client/ConsultationsList";
import ClientPortalShell, { ClientPortalLoading } from "@/components/client/ClientPortalShell";
import { DemoDataNotice, UnavailableState } from "@/components/client/PortalUi";
import { requireUser } from "@/features/auth/session";
import { getClientPortalData } from "@/features/client/portalData";

export const metadata: Metadata = {
  title: "My Consultations | Client Portal | The Future Path Studio",
  robots: { index: false },
};

// My Consultations (W5, Utsab). Both the page and getClientPortalData() call
// requireUser() inside the Suspense boundary.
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
  await requireUser();
  const data = await getClientPortalData();
  return (
    <>
      {data.source === "sample" ? <DemoDataNotice /> : null}
      {data.consultations.status === "unavailable" ? (
        <UnavailableState what="Consultations" />
      ) : (
        <ConsultationsList consultations={data.consultations.data} />
      )}
    </>
  );
}
