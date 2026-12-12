import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** One card of Mein Konto, reachable as /konto#<id>. */
export function KontoSection({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      // scroll-mt: the sticky navbar must not cover the heading after a jump
      className="scroll-mt-24 rounded-2xl border border-border/70 bg-card p-5 shadow-lift sm:p-6"
    >
      <h2 id={`${id}-title`} className="font-display text-xl font-bold">
        {title}
      </h2>
      {intro && <div className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{intro}</div>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

/** A block inside a section; every block after the first gets a divider. */
export function KontoBlock({ title, children, className }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("border-border/70 [&:not(:first-child)]:mt-6 [&:not(:first-child)]:border-t [&:not(:first-child)]:pt-6", className)}>
      {title && <h3 className="text-base font-semibold">{title}</h3>}
      {children}
    </div>
  );
}

/** Inline error under a form, read out by screen readers. */
export function FormError({ id, children }: { id?: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <p id={id} role="alert" className="text-sm leading-snug text-destructive">
      {children}
    </p>
  );
}
