import { connection } from "next/server";
import type { Metadata } from "next";
import { Suspense } from "react";
import SignOutButton from "@/components/auth/SignOutButton";
import { PortalLoading, PortalShell } from "@/components/portal/PortalShell";
import { requireUser } from "@/features/auth/session";

export const metadata: Metadata = {
  title: "Client Portal | The Future Path Studio",
  robots: { index: false },
};

// Placeholder client portal. Its features (enquiries, saved resources, service
// requests) depend on the PR #17 database tables and are not built yet.
export default function ClientPortalPage() {
  return (
    <PortalShell>
      <Suspense fallback={<PortalLoading label="Loading your account…" />}>
        <ClientPortal />
      </Suspense>
    </PortalShell>
  );
}

// Reads the session, so it streams in behind the Suspense boundary.
async function ClientPortal() {
await connection();
  const user = await requireUser();
  return (
    <>
      <p className="text-[13px]/[18px] font-semibold text-brand-secondary">CLIENT PORTAL</p>
      <h1 className="text-[32px]/[40px] font-bold text-foreground min-[600px]:text-[40px]/[48px]">Welcome</h1>
      <p className="text-base/[26px] text-muted">
        You are signed in as <span className="font-semibold text-foreground">{user.email}</span>.
      </p>
      <p className="text-base/[26px] text-muted">
        Your enquiries, saved resources and service requests will appear here once client accounts are fully set up.
      </p>
      <SignOutButton />
    </>
  );
}
