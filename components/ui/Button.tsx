import type { ComponentPropsWithoutRef } from "react";

type ButtonProps = ComponentPropsWithoutRef<"button"> & {
  variant?: "primary" | "secondary" | "accent";
  loading?: boolean;
};

export default function Button({ variant = "primary", loading = false, disabled, type = "button", className = "", children, ...props }: ButtonProps) {
  return <button {...props} type={type} disabled={disabled || loading} aria-busy={loading} className={`fps-button-${variant} ${className}`}>
    {loading ? "Please wait…" : children}
  </button>;
}
