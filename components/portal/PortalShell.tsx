import type { ReactNode } from "react";

// Placeholder layout for the protected portal pages until their Figma designs
// exist. Uses the shared design tokens only.
export function PortalShell({ children }: { children: ReactNode }) {
  return (
    <main className="bg-background px-5 py-16 min-[1200px]:py-24">
      <div className="mx-auto flex w-full max-w-[880px] flex-col items-start gap-5 rounded-fps-medium border border-border bg-surface p-6 shadow-[0_6px_18px_rgba(15,36,56,0.1)] min-[600px]:p-12">
        {children}
      </div>
    </main>
  );
}

export function PortalLoading({ label }: { label: string }) {
  return (
    <p role="status" className="text-base/[26px] text-muted">
      {label}
    </p>
  );
}
