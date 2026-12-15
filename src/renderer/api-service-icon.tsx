import type { LucideIcon } from 'lucide-react';

export function ApiServiceIcon({ icon: Icon }: { icon: LucideIcon }) {
  return <span className="grid size-[52px] shrink-0 place-items-center rounded-[13px] border bg-muted" aria-hidden="true">
    <Icon className="size-6" />
  </span>;
}
