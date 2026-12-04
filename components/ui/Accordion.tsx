import type { ReactNode } from "react";

export default function Accordion({ items }: { items: readonly { id: string; title: string; content: ReactNode }[] }) {
  return <div className="divide-y divide-border">{items.map(item => <details key={item.id} className="py-4">
    <summary className="cursor-pointer font-semibold focus-visible:outline-2 focus-visible:outline-brand-primary">{item.title}</summary>
    <div className="pt-3 text-muted">{item.content}</div>
  </details>)}</div>;
}
