"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { removeSavedResource, type RemoveSavedResourceResult } from "@/features/client/savedResources";

// Remove control for a saved resource (W5-U3, Utsab). Removes by saved-row id
// and refreshes the list only after the database confirms the delete.
export default function RemoveSavedResourceButton({
  savedId,
  title,
}: {
  savedId: string;
  title?: string | null;
}) {
  const router = useRouter();
  const [result, setResult] = useState<RemoveSavedResourceResult | null>(null);
  const [pending, startTransition] = useTransition();

  function handleRemove() {
    startTransition(async () => {
      setResult(null);
      const next = await removeSavedResource(savedId);
      setResult(next);
      if (next.status === "removed") router.refresh();
    });
  }

  return (
    <div className="flex flex-col items-start gap-1.5">
      <button
        type="button"
        onClick={handleRemove}
        disabled={pending}
        aria-busy={pending}
        aria-label={title ? `Remove ${title}` : "Remove saved resource"}
        className="rounded-fps-medium border border-border bg-surface px-4 py-2 text-sm/[normal] font-semibold text-foreground hover:border-[#c0392b] hover:text-error disabled:cursor-wait disabled:opacity-70"
      >
        {pending ? "Removing…" : "Remove"}
      </button>
      <div role="status" aria-live="polite" className="text-xs/[18px] text-error empty:hidden">
        {result?.status === "unauthenticated" ? <p>Please log in to remove saved resources.</p> : null}
        {result?.status === "not_found" ? <p>This saved resource could not be found.</p> : null}
        {result?.status === "unavailable" ? <p>Removing resources is not available yet.</p> : null}
        {result?.status === "error" ? <p>Something went wrong. Please try again.</p> : null}
      </div>
    </div>
  );
}
