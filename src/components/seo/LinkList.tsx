import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export interface LinkItem {
  to: string;
  /** Descriptive anchor text with the place names (content-strategy §5). */
  label: ReactNode;
  /** Optional second line, e.g. a price. */
  meta?: ReactNode;
}

/** Inset-grouped list of internal links (iOS settings style), 56 px rows. */
export function LinkList({ items, className }: { items: LinkItem[]; className?: string }) {
  if (!items.length) return null;
  return (
    <ul className={cn("divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/70 bg-card shadow-lift", className)}>
      {items.map((it) => (
        <li key={it.to}>
          <Link
            to={it.to}
            className="group flex min-h-[56px] items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-secondary/40 sm:px-5"
          >
            <span className="min-w-0">
              <span className="block font-semibold leading-snug">{it.label}</span>
              {it.meta && <span className="mt-0.5 block text-sm text-muted-foreground">{it.meta}</span>}
            </span>
            <ChevronRight
              className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
              aria-hidden
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Auf dieser Seite": anchor chips to the page's sections. One scrollable
 * row on phones (no page overflow), wrapped from `md`.
 */
export function OnThisPage({ items, className }: { items: { id: string; label: string }[]; className?: string }) {
  if (items.length < 2) return null;
  return (
    <nav aria-label="Auf dieser Seite" className={cn("-mx-5 md:mx-0", className)}>
      <ul className="no-scrollbar flex gap-2 overflow-x-auto px-5 pb-1 md:flex-wrap md:overflow-visible md:px-0">
        {items.map((it) => (
          <li key={it.id} className="shrink-0">
            <a
              href={`#${it.id}`}
              className="inline-flex h-11 items-center rounded-full border border-border bg-card px-4 text-sm font-semibold transition-colors hover:border-foreground/40"
            >
              {it.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
