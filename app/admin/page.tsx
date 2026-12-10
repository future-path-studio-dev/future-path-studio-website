import type { Metadata } from "next";
import { Suspense } from "react";
import SignOutButton from "@/components/auth/SignOutButton";
import { PortalLoading, PortalShell } from "@/components/portal/PortalShell";
import { requireAdmin } from "@/features/auth/session";

export const metadata: Metadata = {
  title: "Admin | The Future Path Studio",
  robots: { index: false },
};

// Placeholder admin area. Admin role resolution is blocked on the PR #17
// database and RLS approval (see features/auth/roles.ts), so requireAdmin()
// currently redirects every signed-in user to /client.
export default function AdminPage() {
  return (
    <PortalShell>
      <Suspense fallback={<PortalLoading label="Checking access…" />}>
        <AdminHome />
      </Suspense>
    </PortalShell>
  );
}

async function AdminHome() {
  const user = await requireAdmin();
  return (
    <>
      <p className="text-[13px]/[18px] font-semibold text-brand-secondary">ADMIN</p>
      <h1 className="text-[32px]/[40px] font-bold text-foreground min-[600px]:text-[40px]/[48px]">Administration</h1>
      <p className="text-base/[26px] text-muted">
        Signed in as <span className="font-semibold text-foreground">{user.email}</span>.
      </p>
      <SignOutButton />
    </>
  );
}
