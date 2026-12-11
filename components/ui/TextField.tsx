import type { ComponentPropsWithoutRef } from "react";

type TextFieldProps = ComponentPropsWithoutRef<"input"> & { id: string; label: string; error?: string };

export default function TextField({ id, label, error, className = "", ...props }: TextFieldProps) {
  const describedBy = [props["aria-describedby"], error ? `${id}-error` : undefined].filter(Boolean).join(" ") || undefined;
  return <div className="flex flex-col gap-2">
    <label htmlFor={id} className="text-sm font-semibold">{label}</label>
    <input {...props} id={id} aria-invalid={error ? true : props["aria-invalid"]} aria-describedby={describedBy} className={`min-h-13 w-full rounded-fps-medium border border-border bg-surface px-4 focus-visible:outline-2 focus-visible:outline-brand-secondary aria-invalid:border-error ${className}`} />
    {error && <p id={`${id}-error`} className="text-sm text-error">{error}</p>}
  </div>;
}
