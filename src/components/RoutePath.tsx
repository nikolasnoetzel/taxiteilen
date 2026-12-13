import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/** Vertical variant of the `.route-dash` motif (same dash rhythm, top to bottom). */
const verticalDash: CSSProperties = {
  backgroundImage: "linear-gradient(to bottom, hsl(var(--foreground) / 0.35) 45%, transparent 45%)",
  backgroundSize: "1.5px 8px",
  backgroundRepeat: "repeat-y",
  backgroundPosition: "center top",
};

/**
 * The A→B motif used across the site: filled origin dot, dashed line,
 * ringed destination dot.
 *
 * `stacked` (opt-in): below `sm` the stops are shown boarding-pass style —
 * origin above destination on a vertical route line, full names, no
 * truncation. From `sm` up it is the regular horizontal motif.
 */
export function RoutePath({
  from,
  to,
  className,
  compact = false,
  stacked = false,
}: {
  from: string;
  to: string;
  className?: string;
  compact?: boolean;
  stacked?: boolean;
}) {
  const textSize = compact ? "text-base" : "text-lg md:text-xl";

  const horizontal = (
    <div className={cn("flex items-center gap-3 min-w-0", stacked ? "hidden sm:flex" : className)}>
      <span className={cn("font-display font-bold tracking-tight truncate", textSize)}>
        {from}
      </span>
      <span className="flex items-center flex-1 min-w-8 gap-0">
        <span className="h-2 w-2 rounded-full bg-foreground shrink-0" />
        <span className="route-dash h-[3px] flex-1" />
        <span className="h-2.5 w-2.5 rounded-full border-2 border-foreground bg-transparent shrink-0" />
      </span>
      <span className={cn("font-display font-bold tracking-tight truncate text-right", textSize)}>
        {to}
      </span>
    </div>
  );

  if (!stacked) return horizontal;

  // Stop names use a fixed 28px line box so the dots sit centred on the first line.
  const stopName = cn(
    "min-w-0 flex-1 break-words font-display font-bold tracking-tight",
    compact ? "text-lg leading-7" : "text-xl leading-7",
  );

  return (
    <div className={cn("min-w-0", className)}>
      <div className="sm:hidden">
        <div className="flex gap-3.5">
          <div aria-hidden="true" className="flex w-2.5 shrink-0 flex-col items-center pt-2.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-foreground" />
            {/* Runs through the row gap down to just above the destination ring */}
            <span className="mt-1 -mb-[0.3125rem] min-h-4 w-[3px] flex-1" style={verticalDash} />
          </div>
          <p className={cn(stopName, "pb-3")}>{from}</p>
        </div>
        <div className="flex gap-3.5">
          <div aria-hidden="true" className="flex w-2.5 shrink-0 flex-col items-center pt-[0.5625rem]">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full border-2 border-foreground bg-transparent" />
          </div>
          <p className={stopName}>{to}</p>
        </div>
      </div>
      {horizontal}
    </div>
  );
}
