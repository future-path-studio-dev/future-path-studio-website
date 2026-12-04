"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export const clientPortalNavigation = [
  { label: "Dashboard", href: "/client", icon: "▦" },
  { label: "My Enquiries", href: "/client/enquiries", icon: "✉" },
  { label: "My Consultations", href: "/client/consultations", icon: "◷" },
  { label: "Saved Resources", href: "/client/saved-resources", icon: "★" },
  { label: "Profile & Settings", href: "/client/profile", icon: "⚙" },
] as const;

// Sidebar on desktop, horizontally scrolling tabs on mobile.
export default function ClientPortalNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Client portal">
      <ul className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 min-[900px]:mx-0 min-[900px]:flex-col min-[900px]:gap-1 min-[900px]:overflow-visible min-[900px]:px-0 min-[900px]:pb-0">
        {clientPortalNavigation.map((item) => {
          const active = pathname === item.href;
          return (
            <li key={item.href} className="shrink-0">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 rounded-fps-medium border px-4 py-2.5 text-sm/[normal] font-semibold whitespace-nowrap transition-colors min-[900px]:border-transparent min-[900px]:py-3 ${
                  active
                    ? "border-brand-primary bg-brand-primary text-white"
                    : "border-border bg-surface text-foreground hover:bg-alternate hover:text-brand-primary min-[900px]:bg-transparent"
                }`}
              >
                <span aria-hidden="true" className="w-4 text-center">
                  {item.icon}
                </span>
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
