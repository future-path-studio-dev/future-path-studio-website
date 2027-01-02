import type { Metadata } from "next";
import { Suspense } from "react";
import SignOutButton from "@/components/auth/SignOutButton";
import ClientDashboard from "@/components/client/ClientDashboard";
import ClientPortalShell, { ClientPortalLoading } from "@/components/client/ClientPortalShell";
import { requireUser } from "@/features/auth/session";
import { getClientPortalData } from "@/features/client/portalData";

export const metadata: Metadata = {
  title: "Client Portal | The Future Path Studio",
  robots: { index: false },
};

// Client dashboard (W5, Utsab). requireUser() (PR #21) protects the page;
// getClientPortalData() is where the signed-in user's data is loaded.
export default function ClientPortalPage() {
  return (
    <ClientPortalShell title="Dashboard" description="An overview of your account." actions={<SignOutButton />}>
      <Suspense fallback={<ClientPortalLoading label="Loading your account…" />}>
        <Dashboard />
      </Suspense>
    </ClientPortalShell>
  );
}

// Reads the session, so it streams in behind the Suspense boundary.
async function Dashboard() {
  const user = await requireUser();
  const data = await getClientPortalData();
  return (
    <>
      {user.email ? (
        <p className="text-sm/[22px] text-muted">
          Signed in as <span className="font-semibold text-foreground">{user.email}</span>
        </p>
      ) : null}
      <ClientDashboard data={data} />
    </>
  );
}
