"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function Nav({ items }: { items: { href: string; label: string; count?: number }[] }) {
  const path = usePathname();
  const root = items[0]?.href;
  return (
    <nav aria-label="Sections" className="flex gap-1 overflow-x-auto md:flex-col">
      {items.map((item) => {
        const active = item.href === root ? path === root : path.startsWith(item.href);
        return (
          <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined}
            className={`flex items-center justify-between gap-2 rounded-md px-3 py-1.5 text-sm whitespace-nowrap ${active ? "bg-accent-soft font-medium text-accent-strong" : "text-muted hover:bg-canvas hover:text-ink"}`}>
            {item.label}
            {!!item.count && <span className="rounded bg-ink/5 px-1.5 text-xs">{item.count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
