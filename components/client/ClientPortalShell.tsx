import type { ReactNode } from "react";
import ClientPortalNav from "./ClientPortalNav";

// Client dashboard layout (W5, Utsab): portal navigation beside the page
// content. Used by every /client page. Presentation only: each page (or its
// data function) must still check the session with requireUser() (PR #21).
export default function ClientPortalShell({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <main className="bg-background">
      <div className="fps-container grid items-start gap-6 py-8 min-[600px]:py-12 min-[900px]:grid-cols-[240px_minmax(0,1fr)] min-[900px]:gap-10">
        <aside className="min-[900px]:sticky min-[900px]:top-[112px]">
          <p className="mb-3 text-[13px]/[normal] font-semibold tracking-[1px] text-brand-accent max-[899px]:hidden">
            CLIENT PORTAL
          </p>
          <ClientPortalNav />
        </aside>
        <div className="flex min-w-0 flex-col gap-6">
          <header className="flex flex-col gap-2">
            <p className="text-[11px]/[normal] font-semibold tracking-[1px] text-brand-accent min-[900px]:hidden">
              CLIENT PORTAL
            </p>
            <h1 className="text-[28px]/[normal] font-bold text-foreground min-[600px]:text-[36px]/[normal]">{title}</h1>
            {description ? <p className="text-sm/[22px] text-muted min-[600px]:text-base/[26px]">{description}</p> : null}
          </header>
          {children}
        </div>
      </div>
    </main>
  );
}

/** Placeholder while portal data streams in. */
export function ClientPortalLoading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <p role="status" className="sr-only">
        {label}
      </p>
      {[0, 1, 2].map((row) => (
        <div
          key={row}
          className="h-[104px] animate-pulse rounded-fps-large border border-border bg-surface motion-reduce:animate-none"
        />
      ))}
    </div>
  );
}
