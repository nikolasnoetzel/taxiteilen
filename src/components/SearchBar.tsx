import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeftRight, ArrowUpDown, CalendarDays, MapPin, Plane, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRoutes } from "@/hooks/use-routes";
import { directionalRoutes } from "@/lib/directions";
import { cn } from "@/lib/utils";

/** "2026-12-12" → "Sa., 12. Dez. 2026" (local date, no timezone shift). */
function formatDateValue(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("de-DE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
}

/**
 * Airbnb-style segmented search: Von / Nach / Datum / CTA.
 * "Von"/"Nach" are constrained to places with active routes.
 *
 * Phones: every segment is one ≥ 60px tappable row. The native <select> /
 * <input type="date"> covers the whole row invisibly (best pickers on iOS and
 * Android, 16px so iOS doesn't zoom) and a styled label shows the value.
 * md and up: the native controls are visible inline, exactly as before.
 *
 * Before hydration (prerendered home page): the Von options come from the
 * route snapshot seeded in createQueryClient(), so the bar looks complete.
 * Picking a route needs JavaScript ("Nach" is enabled by state, and the
 * selects have no name). The form is still a GET form to /suche, so a tap
 * on "Fahrten finden" before hydration opens the search with the date, if
 * one is set. /suche itself is a client-only page and needs JavaScript;
 * without it, dist/spa.html shows a <noscript> notice with links to the
 * prerendered pages (scripts/prerender.mjs). After hydration onSubmit
 * builds the full /suche?route=…&richtung=…&datum=… URL.
 */
export function SearchBar({ className }: { className?: string }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { data: routes } = useRoutes();
  const options = useMemo(() => directionalRoutes(routes ?? []), [routes]);

  // Prefill from the URL on /suche so the current search stays visible.
  const [selectedKey, setSelectedKey] = useState<string>(() => {
    const route = params.get("route");
    const dir = params.get("richtung");
    return route && (dir === "to_hub" || dir === "from_hub") ? `${route}:${dir}` : "";
  });
  const [date, setDate] = useState<string>(() => params.get("datum") ?? "");

  const selected = options.find((o) => o.key === selectedKey) ?? null;
  const froms = useMemo(
    () => [...new Map(options.map((o) => [o.from, o])).keys()],
    [options]
  );
  const tosForFrom = useMemo(
    () => options.filter((o) => !selected || o.from === selected.from),
    [options, selected]
  );

  const setFrom = (from: string) => {
    const first = options.find((o) => o.from === from);
    if (first) setSelectedKey(first.key);
  };
  const swap = () => {
    if (!selected) return;
    const reversed = options.find((o) => o.from === selected.to && o.to === selected.from);
    if (reversed) setSelectedKey(reversed.key);
  };

  const search = () => {
    const params = new URLSearchParams();
    if (selected) {
      params.set("route", selected.route.id);
      params.set("richtung", selected.direction);
    }
    if (date) params.set("datum", date);
    navigate(`/suche?${params.toString()}`);
  };

  const dateLabel = formatDateValue(date);
  // Set after mount: prerendered HTML is built on another day than it is
  // viewed, so a render-time date would not match during hydration.
  const [today, setToday] = useState<string | undefined>(undefined);
  useEffect(() => {
    setToday(new Date().toISOString().split("T")[0]);
  }, []);

  // One tappable row per segment on phones; inline segment from md.
  const seg =
    "relative flex min-h-[60px] min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-2xl px-4 py-2.5 transition-colors active:bg-secondary/70 max-md:has-[:focus-visible]:ring-2 max-md:has-[:focus-visible]:ring-ring md:min-h-0 md:gap-2.5 md:rounded-none md:px-5 md:py-3 md:active:bg-transparent";
  // Inset hairline between stacked rows (iOS list style); vertical divider from md.
  const segDivider =
    "before:pointer-events-none before:absolute before:inset-x-4 before:-top-0.5 before:h-px before:bg-border/70 md:border-l md:border-border/70 md:before:hidden";
  const segLabel =
    "block text-[12px] font-semibold uppercase tracking-wider text-muted-foreground md:text-[11px]";
  const segValue = "mt-0.5 line-clamp-2 break-words text-base font-semibold leading-snug md:hidden";
  // Invisible full-row overlay on phones, the visible inline control from md.
  const nativeControl =
    "absolute inset-0 h-full w-full bg-transparent text-base font-semibold opacity-0 outline-none md:static md:h-auto md:text-sm md:opacity-100";
  const segSelect = cn(nativeControl, "cursor-pointer appearance-none disabled:cursor-default");

  return (
    <form
      role="search"
      action="/suche"
      method="get"
      onSubmit={(e) => {
        e.preventDefault();
        search();
      }}
      className={cn(
        "bg-card rounded-3xl md:rounded-full shadow-lift-lg border border-border/70 p-2 flex flex-col md:flex-row md:items-center gap-1",
        className
      )}
    >
      {/* Von / Nach share a wrapper on phones so the swap button can sit between them */}
      <div className="relative flex flex-col gap-1 md:contents">
        <label className={cn(seg, "pr-16 md:pr-5")}>
          <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="block min-w-0 flex-1">
            <span className={segLabel}>Von</span>
            <span aria-hidden className={cn(segValue, !selected && "text-muted-foreground")}>
              {selected?.from ?? "Startort wählen"}
            </span>
            <select
              aria-label="Von"
              className={segSelect}
              value={selected?.from ?? ""}
              onChange={(e) => setFrom(e.target.value)}
            >
              <option value="" disabled>Startort wählen</option>
              {froms.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          </span>
        </label>

        <button
          onClick={swap}
          disabled={!selected}
          className="absolute right-3 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card shadow-lift transition-colors hover:border-foreground active:bg-secondary max-md:disabled:opacity-40 md:static md:h-9 md:w-9 md:shrink-0 md:translate-y-0 md:bg-transparent md:shadow-none md:active:bg-transparent"
          aria-label="Richtung tauschen"
          type="button"
        >
          <ArrowUpDown className="h-4 w-4 md:hidden" aria-hidden />
          <ArrowLeftRight className="hidden h-3.5 w-3.5 md:block" aria-hidden />
        </button>

        <label className={cn(seg, segDivider, "pr-16 md:pr-5", !selected && "cursor-default active:bg-transparent")}>
          <Plane className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="block min-w-0 flex-1">
            <span className={segLabel}>Nach</span>
            <span aria-hidden className={cn(segValue, !selected && "text-muted-foreground")}>
              {selected?.to ?? "Ziel wählen"}
            </span>
            <select
              aria-label="Nach"
              className={segSelect}
              value={selectedKey}
              onChange={(e) => setSelectedKey(e.target.value)}
              disabled={!selected}
            >
              <option value="" disabled>Ziel wählen</option>
              {tosForFrom.map((o) => (
                <option key={o.key} value={o.key}>{o.to}</option>
              ))}
            </select>
          </span>
        </label>
      </div>

      <label className={cn(seg, segDivider)}>
        <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="block min-w-0 flex-1">
          <span className={segLabel}>Datum</span>
          <span aria-hidden className={cn(segValue, !dateLabel && "text-muted-foreground")}>
            {dateLabel ?? "Beliebiges Datum"}
          </span>
          <input
            type="date"
            name="datum"
            aria-label="Datum"
            className={nativeControl}
            value={date}
            min={today}
            onChange={(e) => setDate(e.target.value)}
          />
        </span>
      </label>

      <Button type="submit" size="lg" className="md:rounded-full m-1 md:m-0 shrink-0">
        <Search /> Fahrten finden
      </Button>
    </form>
  );
}
