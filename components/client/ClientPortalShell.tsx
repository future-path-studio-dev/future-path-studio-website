import type { ReactNode } from "react";
import ClientPortalNav from "./ClientPortalNav";

// Client dashboard layout (W5, Utsab): portal navigation beside the page
// content. Used by every /client page. Presentation only: each page (or its
// data function) must still check the session with requireUser() (PR #21).
export default function ClientPortalShell({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  /** Optional content on the right of the page title, e.g. the Log out button. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto grid w-full max-w-[1440px] grid-cols-[minmax(0,1fr)] items-start gap-6 px-5 py-6 min-[600px]:py-8 min-[900px]:grid-cols-[260px_minmax(0,1fr)] min-[900px]:gap-8 min-[900px]:px-[clamp(32px,5vw,72px)]">
      <aside className="min-w-0 min-[900px]:sticky min-[900px]:top-[88px] min-[900px]:rounded-fps-large min-[900px]:border min-[900px]:border-border min-[900px]:bg-surface min-[900px]:p-4 min-[900px]:shadow-[0_6px_18px_rgba(15,36,56,0.06)]">
        <p className="mb-3 px-2 text-[12px]/[normal] font-semibold tracking-[1px] text-muted max-[899px]:hidden">MY ACCOUNT</p>
        <ClientPortalNav />
      </aside>
      <div className="flex min-w-0 flex-col gap-6 rounded-fps-large border border-border bg-surface p-5 shadow-[0_6px_18px_rgba(15,36,56,0.06)] min-[600px]:p-8">
        <header className="flex flex-col gap-4 border-b border-border pb-5 min-[600px]:flex-row min-[600px]:items-start min-[600px]:justify-between">
          <div className="flex flex-col gap-2">
            <h1 className="text-[26px]/[normal] font-bold text-foreground min-[600px]:text-[32px]/[normal]">{title}</h1>
            {description ? <p className="text-sm/[22px] text-muted min-[600px]:text-base/[26px]">{description}</p> : null}
          </div>
          {actions ? <div className="shrink-0">{actions}</div> : null}
        </header>
        {children}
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
