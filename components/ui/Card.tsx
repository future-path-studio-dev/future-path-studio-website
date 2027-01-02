import type { ComponentPropsWithoutRef } from "react";

export default function Card({ className = "", ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={`fps-card ${className}`} />;
}
