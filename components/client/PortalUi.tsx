import Link from "next/link";
import type { ReactNode } from "react";
import type { StatusTone } from "@/features/client/format";

// Small shared pieces for the client portal pages.

const toneClass: Record<StatusTone, string> = {
  info: "border-[#c7d8fb] bg-[#eaf0fe] text-info",
  progress: "border-[#efdcb4] bg-[#fbf2e3] text-warning",
  success: "border-[#c4e0c6] bg-[#e9f3ea] text-success",
  neutral: "border-border bg-alternate text-muted",
  danger: "border-[#f1c4c4] bg-[#fdf0f0] text-error",
};

export function StatusChip({ label, tone }: { label: string; tone: StatusTone }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-3 py-1 text-xs/[normal] font-semibold ${toneClass[tone]}`}
    >
      <span className="sr-only">Status: </span>
      {label}
    </span>
  );
}

export function PortalCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-fps-large border border-border bg-surface p-5 shadow-[0_6px_18px_rgba(15,36,56,0.06)] min-[600px]:p-6 ${className}`}
    >
      {children}
    </div>
  );
}

export function EmptyState({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action?: { label: string; href: string };
}) {
  return (
    <PortalCard className="flex flex-col items-center gap-3 py-10 text-center">
      <h2 className="text-lg/[normal] font-semibold text-foreground">{title}</h2>
      <p className="max-w-[440px] text-sm/[22px] text-muted">{text}</p>
      {action ? (
        <Link
          href={action.href}
          className="mt-2 inline-flex items-center rounded-fps-medium bg-brand-primary px-5 py-3 text-sm/[normal] font-semibold text-white hover:bg-brand-hover"
        >
          {action.label}
        </Link>
      ) : null}
    </PortalCard>
  );
}

/** Shown when a portal read failed, so a failed load is never shown as empty. */
export function UnavailableState({ what }: { what: string }) {
  return (
    <PortalCard className="flex flex-col items-center gap-3 py-10 text-center">
      <h2 className="text-lg/[normal] font-semibold text-foreground">{what} are temporarily unavailable</h2>
      <p className="max-w-[440px] text-sm/[22px] text-muted">
        We couldn’t load this right now. Please refresh the page or try again shortly.
      </p>
    </PortalCard>
  );
}

/** Visible label for local demo fixtures (never shown for live data). */
export function DemoDataNotice() {
  return (
    <p className="rounded-fps-medium border border-[#efdcb4] bg-[#fbf2e3] px-4 py-3 text-sm/[22px] text-foreground">
      <strong className="font-semibold">Demo data.</strong> This is sample content for local development, not a real account.
    </p>
  );
}
