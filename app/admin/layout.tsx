import type { ReactNode } from "react";
import Footer from "@/components/layout/Footer";
import Navbar from "@/components/layout/Navbar";

// Presentation only. Layouts are not a security boundary: every page, Server
// Action and data function under /admin calls requireAdmin() itself.
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Navbar />
      <div className="flex-1">{children}</div>
      <Footer />
    </>
  );
}
