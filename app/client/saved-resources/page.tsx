import type { Metadata } from "next";
import { Suspense } from "react";
import SavedResourcesList from "@/components/client/SavedResourcesList";
import ClientPortalShell, { ClientPortalLoading } from "@/components/client/ClientPortalShell";
import { requireUser } from "@/features/auth/session";
import { getClientPortalData } from "@/features/client/portalData";

export const metadata: Metadata = {
  title: "Saved Resources | Client Portal | The Future Path Studio",
  robots: { index: false },
};

// Saved Resources (W5, Utsab). Both the page and getClientPortalData() call
// requireUser() inside the Suspense boundary.
export default function ClientSavedResourcesPage() {
  return (
    <ClientPortalShell title="Saved Resources" description="Resources you have saved for later.">
      <Suspense fallback={<ClientPortalLoading label="Loading your saved resources…" />}>
        <SavedResourcesContent />
      </Suspense>
    </ClientPortalShell>
  );
}

async function SavedResourcesContent() {
  await requireUser();
  const data = await getClientPortalData();
  return <SavedResourcesList resources={data.savedResources} />;
}
