"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { saveResource, type SaveResourceResult } from "@/features/client/savedResources";

// Save control for the public resource detail page (W5-U3, Utsab). Calls the
// server action with the resource slug only; guests get a login prompt and
// nothing is written. Success is shown only after the database confirms it.
export default function SaveResourceButton({
  resourceSlug,
  resourceTitle,
}: {
  resourceSlug: string;
  resourceTitle: string;
}) {
  const [result, setResult] = useState<SaveResourceResult | null>(null);
  const [pending, startTransition] = useTransition();
  const saved = result?.status === "saved" || result?.status === "already_saved";

  function handleSave() {
    startTransition(async () => {
      setResult(null);
      const next = await saveResource({ resourceSlug });
      setResult(next);
    });
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <button
        type="button"
        onClick={handleSave}
        disabled={pending || saved}
        aria-busy={pending}
        aria-label={saved ? `Saved: ${resourceTitle}` : `Save ${resourceTitle}`}
        className="rounded-fps-medium border border-border bg-surface px-4 py-2 text-sm/[normal] font-semibold text-brand-primary hover:border-brand-secondary disabled:cursor-default disabled:opacity-70"
      >
        {pending ? "Saving…" : saved ? "♥ Saved" : "♡ Save"}
      </button>
      <div role="status" aria-live="polite" className="text-xs/[18px] text-muted empty:hidden">
        {result?.status === "saved" ? (
          <p>
            Saved to your{" "}
            <Link href="/client/saved-resources" className="font-semibold text-brand-primary hover:underline">
              saved resources
            </Link>
            .
          </p>
        ) : null}
        {result?.status === "already_saved" ? (
          <p>
            This resource is already in your{" "}
            <Link href="/client/saved-resources" className="font-semibold text-brand-primary hover:underline">
              saved resources
            </Link>
            .
          </p>
        ) : null}
        {result?.status === "unauthenticated" ? (
          <p>
            <Link href="/login" className="font-semibold text-brand-primary hover:underline">
              Log in
            </Link>{" "}
            to save this resource.
          </p>
        ) : null}
        {result?.status === "not_found" ? <p>This resource is not available.</p> : null}
        {result?.status === "unavailable" ? <p>Saving resources is not available yet.</p> : null}
        {result?.status === "error" ? <p>Something went wrong. Please try again.</p> : null}
      </div>
    </div>
  );
}
