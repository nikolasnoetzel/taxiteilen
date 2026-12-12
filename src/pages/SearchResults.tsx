import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { CalendarX2, Loader2, Plus, RotateCw, Search, WifiOff } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { SearchBar } from "@/components/SearchBar";
import { RideCard } from "@/components/RideCard";
import { Button } from "@/components/ui/button";
import { useRideSearch } from "@/hooks/use-rides";
import { useRoutes } from "@/hooks/use-routes";
import { createRideHref, isIsoDay, isUuid, parseDirection, searchHref } from "@/lib/ride-params";
import { cn } from "@/lib/utils";

/** "2026-12-12" → "Sa., 12. Dez." for the compact search summary. */
function formatSearchDate(value: string | undefined): string | null {
  const m = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "numeric", month: "short" }).format(d);
}

const SearchResults = () => {
  const [params] = useSearchParams();
  // Malformed values are left out instead of sent: PostgREST would answer a
  // bad uuid with a 400 (three retries, ~9 s spinner), a bad day cannot be
  // turned into a time range at all
  const rawRoute = params.get("route");
  const routeId = isUuid(rawRoute) ? rawRoute : undefined;
  const direction = parseDirection(params.get("richtung"));
  const rawDate = params.get("datum");
  const date = isIsoDay(rawDate) ? rawDate : undefined;

  const { data: routes } = useRoutes();
  const { data: rides, isLoading, isError, isFetching, refetch } = useRideSearch({ routeId, direction, date });

  const routeMap = new Map((routes ?? []).map((r) => [r.id, r]));
  const results = (rides ?? []).filter((r) => routeMap.has(r.route_id));

  // Phones: once a route is chosen, collapse the search form into a one-line
  // summary so the results start above the fold. "Ändern" reopens the form.
  const searchKey = params.toString();
  const [editingFor, setEditingFor] = useState<string | null>(null);
  const editing = editingFor === searchKey;
  const activeRoute = routeId ? routeMap.get(routeId) : undefined;
  const summary =
    activeRoute && (direction === "to_hub" || direction === "from_hub")
      ? {
          from: direction === "to_hub" ? activeRoute.city.name : activeRoute.hub.name,
          to: direction === "to_hub" ? activeRoute.hub.name : activeRoute.city.name,
        }
      : null;
  const showSummary = Boolean(summary) && !editing;
  const dateLabel = formatSearchDate(date);
  // "Fahrt anbieten" keeps everything that was searched for, the day included
  const offerHref = createRideHref({ routeId, direction, date });

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />

      <main className="flex-1">
        <div className="border-b border-border bg-card/50">
          <div className="container py-6 md:py-8">
            <h1 className="mb-4 text-2xl font-bold md:mb-6 md:text-3xl">Fahrt finden</h1>

            {summary && showSummary && (
              <button
                type="button"
                onClick={() => setEditingFor(searchKey)}
                className="flex w-full min-w-0 items-center gap-3 rounded-2xl border border-border/70 bg-card p-4 text-left shadow-lift transition-transform active:scale-[0.99] md:hidden"
                aria-label={`Suche ändern: ${summary.from} nach ${summary.to}, ${dateLabel ?? "beliebiges Datum"}`}
              >
                <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="block min-w-0 flex-1">
                  <span className="block break-words font-display font-bold leading-snug">
                    {summary.from} → {summary.to}
                  </span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">
                    {dateLabel ?? "Beliebiges Datum"}
                  </span>
                </span>
                <span className="shrink-0 rounded-full bg-secondary px-3.5 py-2 text-[13px] font-semibold">
                  Ändern
                </span>
              </button>
            )}

            {/* Remount on a new search so the form shows the current URL state */}
            <SearchBar
              key={searchKey}
              className={cn("max-w-4xl", showSummary && "hidden md:flex")}
            />
          </div>
        </div>

        <div className="container py-6 md:py-10">
          {isLoading ? (
            <div className="flex items-center justify-center py-24 text-muted-foreground">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Fahrten werden geladen …
            </div>
          ) : isError && !rides ? (
            // The request failed: that says nothing about whether rides exist
            <div className="mx-auto max-w-md py-12 text-center md:py-20" role="alert">
              <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-secondary">
                <WifiOff className="h-6 w-6 text-muted-foreground" />
              </div>
              <h2 className="font-display text-xl font-bold">Fahrten konnten nicht geladen werden</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                Gerade klappt die Verbindung nicht. Prüf dein Netz und versuch es noch einmal.
              </p>
              <Button className="mt-6 w-full sm:w-auto" onClick={() => void refetch()} disabled={isFetching}>
                {isFetching ? <Loader2 className="animate-spin" /> : <RotateCw />} Erneut versuchen
              </Button>
            </div>
          ) : results.length === 0 ? (
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              className="mx-auto max-w-md py-12 text-center md:py-20"
            >
              <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-secondary">
                <CalendarX2 className="h-6 w-6 text-muted-foreground" />
              </div>
              {date && dateLabel ? (
                // A day was picked: only that day is empty, other days may have rides
                <>
                  <h2 className="font-display text-xl font-bold">Keine Fahrt am {dateLabel}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    An diesem Tag ist {routeId ? "auf dieser Strecke " : ""}noch keine Fahrt eingestellt.
                    Schau dir alle Termine an oder biete die Fahrt an diesem Tag selbst an.
                  </p>
                  <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
                    <Button className="w-full sm:w-auto" asChild>
                      <Link to={offerHref}>
                        <Plus /> Fahrt anbieten
                      </Link>
                    </Button>
                    <Button variant="outline" className="w-full sm:w-auto" asChild>
                      <Link to={searchHref({ routeId, direction })}>Alle Termine ansehen</Link>
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <h2 className="font-display text-xl font-bold">
                    {routeId ? "Noch keine Fahrt auf dieser Strecke" : "Gerade keine offene Fahrt"}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    Sei die erste Person: Biete die Fahrt an und andere schließen sich
                    dir an. Jede Mitfahrt senkt deine Kosten.
                  </p>
                  <Button className="mt-6 w-full sm:w-auto" asChild>
                    <Link to={offerHref}>
                      <Plus /> Fahrt anbieten
                    </Link>
                  </Button>
                </>
              )}
            </motion.div>
          ) : (
            <>
              <p className="mb-4 text-sm text-muted-foreground md:mb-6">
                {results.length} {results.length === 1 ? "Fahrt" : "Fahrten"} gefunden
              </p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 lg:grid-cols-3">
                {results.map((ride, i) => (
                  <motion.div
                    key={ride.id}
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.04 }}
                    className="min-w-0"
                  >
                    <RideCard ride={ride} route={routeMap.get(ride.route_id)!} className="h-full" />
                  </motion.div>
                ))}
              </div>
              <div className="mt-8 rounded-2xl border border-dashed border-border p-5 text-center md:mt-10 md:p-6">
                <p className="text-sm text-muted-foreground">
                  Keine passende Zeit dabei?{" "}
                  <Link
                    to={offerHref}
                    className="-my-3 inline-block py-3 font-semibold text-foreground underline underline-offset-4 hover:no-underline"
                  >
                    Biete deine eigene Fahrt an
                  </Link>
                </p>
              </div>
            </>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default SearchResults;
