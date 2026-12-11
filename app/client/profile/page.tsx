import type { Metadata } from "next";
import { Suspense } from "react";
import ProfileForm from "@/components/client/ProfileForm";
import ClientPortalShell, { ClientPortalLoading } from "@/components/client/ClientPortalShell";
import { getClientPortalData } from "@/features/client/portalData";

export const metadata: Metadata = {
  title: "Profile & Settings | Client Portal | The Future Path Studio",
  robots: { index: false },
};

// Profile & Settings (W5, Utsab). Protected by the auth proxy and requireUser() from PR #21;
// getClientPortalData() is where the signed-in user's data is loaded.
export default function ClientProfilePage() {
  return (
    <ClientPortalShell title="Profile & Settings" description="Manage your personal details and account settings.">
      <Suspense fallback={<ClientPortalLoading label="Loading your profile…" />}>
        <ProfileContent />
      </Suspense>
    </ClientPortalShell>
  );
}

async function ProfileContent() {
  const data = await getClientPortalData();
  return <ProfileForm profile={data.profile} />;
}
