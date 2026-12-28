import type { Metadata } from "next";
import { Suspense } from "react";
import ProfileForm from "@/components/client/ProfileForm";
import ClientPortalShell, { ClientPortalLoading } from "@/components/client/ClientPortalShell";
import { DemoDataNotice, UnavailableState } from "@/components/client/PortalUi";
import { requireUser } from "@/features/auth/session";
import { getClientPortalData } from "@/features/client/portalData";

export const metadata: Metadata = {
  title: "Profile & Settings | Client Portal | The Future Path Studio",
  robots: { index: false },
};

// Profile & Settings (W5, Utsab). Both the page and getClientPortalData() call
// requireUser() inside the Suspense boundary.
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
  await requireUser();
  const data = await getClientPortalData();
  return (
    <>
      {data.source === "sample" ? <DemoDataNotice /> : null}
      {data.profile.status === "unavailable" ? (
        <UnavailableState what="Profile details" />
      ) : (
        <ProfileForm profile={data.profile.data} />
      )}
    </>
  );
}
