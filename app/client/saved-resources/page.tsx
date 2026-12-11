import type { Metadata } from "next";
import { Suspense } from "react";
import SavedResourcesList from "@/components/client/SavedResourcesList";
import ClientPortalShell, { ClientPortalLoading } from "@/components/client/ClientPortalShell";
import { getClientPortalData } from "@/features/client/portalData";

export const metadata: Metadata = {
  title: "Saved Resources | Client Portal | The Future Path Studio",
  robots: { index: false },
};

// Saved Resources (W5, Utsab). Protected by the auth proxy and requireUser() from PR #21;
// getClientPortalData() is where the signed-in user's data is loaded.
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
  const data = await getClientPortalData();
  return <SavedResourcesList resources={data.savedResources} />;
}
