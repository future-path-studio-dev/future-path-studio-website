import type { ReactNode } from "react";
import ClientPortalHeader from "@/components/client/ClientPortalHeader";

// Client portal frame: its own slim app header instead of the public Navbar
// and Footer, so signed-in pages look like an account area, not the marketing
// site. Presentation only. Layouts are not a security boundary: every page and
// Server Action under /client calls requireUser() itself.
export default function ClientLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-alternate">
      <ClientPortalHeader />
      <div className="flex-1">{children}</div>
    </div>
  );
}
