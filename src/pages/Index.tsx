import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowRight,
  ChevronDown,
  HandCoins,
  PhoneCall,
  PlaneLanding,
  PlaneTakeoff,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { SearchBar } from "@/components/SearchBar";
import { RouteStack } from "@/components/RideCard";
import { Button } from "@/components/ui/button";
import { useRoutes, type RouteWithPlaces } from "@/hooks/use-routes";
import { directionalRoutes } from "@/lib/directions";
import { seatPriceCents, riderCharge, formatEuro } from "@/lib/pricing";
import type { RideDirection } from "@/integrations/supabase/types";
import { cn } from "@/lib/utils";
import { isAppHydrated, useAnimateOnMount } from "@/hooks/use-hydrated";
import AllRoutesList from "@/pages/seo/AllRoutesList";

// Entrance animations only for elements mounted after the first client render.
// Prerendered HTML and the hydration render use initial={false}, so content is
// visible without JS and matches the server markup (see use-hydrated.ts).
const fadeUp = {
  initial: { opacity: 0, y: 24 } as { opacity: number; y: number } | false,
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "-80px" },
  transition: { duration: 0.55, ease: [0.21, 0.65, 0.36, 1] as const },
};

/** Airports in the order we launched them; unknown hubs follow alphabetically. */
const HUB_ORDER = ["HAM", "BER", "MUC", "FRA", "DUS", "CGN", "STR", "HAJ", "NUE", "LEJ", "BRE", "DTM", "DRS"];

const DIRECTIONS: { value: RideDirection; label: string; icon: typeof PlaneTakeoff }[] = [
  { value: "to_hub", label: "Zum Flughafen", icon: PlaneTakeoff },
  { value: "from_hub", label: "Vom Flughafen", icon: PlaneLanding },
];

/**
 * "Beliebte Strecken": one airport at a time instead of all 56 directional
 * cards. Airport chips (horizontal snap scroller on phones, wrapped from md),
 * a direction toggle, and the selected airport's routes below.
 */
function PopularRoutes({ routes, isLoading }: { routes: RouteWithPlaces[]; isLoading: boolean }) {
  const groups = useMemo(() => {
    const byHub = new Map<string, RouteWithPlaces[]>();
    for (const r of routes) byHub.set(r.hub.id, [...(byHub.get(r.hub.id) ?? []), r]);
    const rank = (code: string) => {
      const i = HUB_ORDER.indexOf(code);
      return i === -1 ? HUB_ORDER.length : i;
    };
    return [...byHub.values()]
      .map((list) => {
        const hub = list[0].hub;
        // The airport's own city first, then the rest alphabetically
        const sorted = [...list].sort(
          (a, b) =>
            Number(b.city_id === hub.city_id) - Number(a.city_id === hub.city_id) ||
            a.city.name.localeCompare(b.city.name, "de")
        );
        return { hub, routes: sorted };
      })
      .sort(
        (a, b) =>
          rank(a.hub.code) - rank(b.hub.code) || a.hub.city_name.localeCompare(b.hub.city_name, "de")
      );
  }, [routes]);

  const [hubId, setHubId] = useState<string | null>(null);
  const [direction, setDirection] = useState<RideDirection>("to_hub");
  const active = groups.find((g) => g.hub.id === hubId) ?? groups[0];
  const options = active
    ? directionalRoutes(active.routes).filter((o) => o.direction === direction)
    : [];

  if (isLoading) {
    return (
      <div aria-hidden className="animate-pulse">
        <div className="flex gap-2 overflow-hidden">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-11 w-28 shrink-0 rounded-full bg-secondary" />
          ))}
        </div>
        <div className="mt-5 h-12 w-full max-w-sm rounded-full bg-secondary" />
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-[164px] rounded-2xl bg-secondary" />
          ))}
        </div>
      </div>
    );
  }
  if (!active) return null;

  return (
    <div className="min-w-0">
      {/* Airport chips: edge-to-edge snap scroller on phones */}
      <div className="-mx-5 md:mx-0">
        <div
          role="group"
          aria-label="Flughafen wählen"
          className="no-scrollbar relative flex snap-x scroll-px-5 gap-2 overflow-x-auto overscroll-x-contain px-5 pb-1 [mask-image:linear-gradient(to_right,#000_calc(100%_-_2.5rem),transparent)] md:flex-wrap md:overflow-visible md:px-0 md:pb-0 md:[mask-image:none]"
        >
          {groups.map(({ hub, routes: hubRoutes }) => {
            const selected = hub.id === active.hub.id;
            return (
              <button
                key={hub.id}
                type="button"
                aria-pressed={selected}
                onClick={(e) => {
                  setHubId(hub.id);
                  e.currentTarget.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
                }}
                className={cn(
                  "relative flex h-11 shrink-0 snap-start items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors active:scale-[0.97]",
                  selected
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-card text-foreground hover:border-foreground/40"
                )}
              >
                {hub.city_name}
                <span
                  className={cn(
                    "font-display text-xs font-bold tracking-wider md:text-[11px]",
                    selected ? "text-background/60" : "text-muted-foreground"
                  )}
                >
                  {hub.code}
                </span>
                <span className="sr-only">
                  , {hubRoutes.length} {hubRoutes.length === 1 ? "Strecke" : "Strecken"}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Direction toggle (segmented control) */}
      <div
        role="group"
        aria-label="Richtung"
        className="mt-5 grid w-full grid-cols-2 gap-1 rounded-full bg-secondary p-1 sm:inline-grid sm:w-auto"
      >
        {DIRECTIONS.map(({ value, label, icon: Icon }) => {
          const selected = value === direction;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={selected}
              onClick={() => setDirection(value)}
              className={cn(
                "flex h-10 min-w-0 items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold transition-all sm:px-5",
                selected ? "bg-card text-foreground shadow-lift" : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon className="hidden h-4 w-4 shrink-0 min-[360px]:block" aria-hidden />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>

      {/* Routes of the selected airport */}
      <motion.ul
        key={`${active.hub.id}:${direction}`}
        initial={isAppHydrated() ? { opacity: 0, y: 10 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.21, 0.65, 0.36, 1] }}
        className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3"
        aria-label={`Strecken ${direction === "to_hub" ? "zum" : "vom"} ${active.hub.name}`}
      >
        {options.map((o) => {
          const perPerson = riderCharge(seatPriceCents(o.route.fixed_price_cents, 4), 1).amount_cents;
          return (
            <li key={o.key} className="min-w-0">
              {/* Ticket-style card: full names on top, price + arrow below the perforation */}
              <Link
                to={`/suche?route=${o.route.id}&richtung=${o.direction}`}
                className="group flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card shadow-lift transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lift-lg active:scale-[0.99]"
              >
                <div className="flex-1 p-4 pb-3 sm:p-5 sm:pb-4">
                  <RouteStack from={o.from} to={o.to} />
                  <p className="mt-2.5 text-sm text-muted-foreground">
                    ~{o.route.duration_min} Min · Festpreis {formatEuro(o.route.fixed_price_cents)}
                  </p>
                </div>
                <div className="mx-4 border-t border-dashed border-border sm:mx-5" />
                <div className="flex items-center justify-between gap-3 p-4 pt-3 sm:p-5 sm:pt-4">
                  <p className="min-w-0">
                    <span className="text-xs text-muted-foreground">ab </span>
                    <span className="font-display text-xl font-bold">{formatEuro(perPerson)}</span>
                    <span className="text-xs font-medium text-muted-foreground"> p.P.</span>
                  </p>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary transition-colors group-hover:bg-accent group-active:bg-accent">
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </span>
                </div>
              </Link>
            </li>
          );
        })}
      </motion.ul>

      <p className="mt-6 text-sm text-muted-foreground">
        {groups.length} Flughäfen · {routes.length} Strecken, jeweils in beide Richtungen.{" "}
        <Link
          to="/suche"
          className="-my-3 inline-block py-3 font-semibold text-foreground underline underline-offset-4 hover:no-underline"
        >
          Alle Fahrten ansehen
        </Link>
      </p>
    </div>
  );
}

const Index = () => {
  const { data: routes, isLoading: routesLoading } = useRoutes();
  const animateIn = useAnimateOnMount();
  const reveal = animateIn ? fadeUp : { ...fadeUp, initial: false as const };

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />

      {/* ---------------- Hero ---------------- */}
      <header className="relative overflow-hidden">
        {/* Route-line backdrop */}
        <svg
          className="pointer-events-none absolute inset-x-0 top-10 mx-auto w-[1400px] max-w-none opacity-[0.07]"
          viewBox="0 0 1400 500"
          fill="none"
          aria-hidden
        >
          <path
            d="M-50 420 C 250 420, 350 80, 700 80 S 1150 420, 1450 420"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeDasharray="1 14"
            strokeLinecap="round"
          />
          <circle cx="700" cy="80" r="7" fill="currentColor" />
        </svg>

        <div className="container relative pt-10 pb-12 md:pt-28 md:pb-24">
          <motion.div
            initial={animateIn ? { opacity: 0, y: 28 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, ease: [0.21, 0.65, 0.36, 1] }}
            className="max-w-3xl"
          >
            <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-border bg-card px-4 py-1.5 text-[13px] font-semibold shadow-lift">
              <span className="h-2 w-2 rounded-full bg-accent" />
              Flughafentransfer, geteilt statt teuer
            </p>
            <h1 className="text-[2.75rem] leading-[1.04] font-extrabold md:text-7xl">
              Ein Taxi. <br className="hidden md:block" />
              Geteilt ist es <span className="serif-accent">fair</span>.
            </h1>
            <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-muted-foreground sm:text-lg md:mt-6 md:text-xl">
              Finde Menschen auf deiner Strecke zum Flughafen, teilt euch den
              Festpreis — bis zu 75&nbsp;% günstiger als allein. Bezahlung und
              Absicherung übernehmen wir.
            </p>
          </motion.div>

          <motion.div
            initial={animateIn ? { opacity: 0, y: 28 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15, duration: 0.65, ease: [0.21, 0.65, 0.36, 1] }}
            className="mt-8 max-w-4xl md:mt-10"
          >
            <SearchBar />
            <p className="mt-4 text-sm text-muted-foreground">
              Oder{" "}
              <Link to="/fahrt-erstellen" className="-my-3 inline-block py-3 font-semibold text-foreground underline underline-offset-4 hover:no-underline">
                biete selbst eine Fahrt an
              </Link>{" "}
              und lass andere deine Kosten senken.
            </p>
          </motion.div>
        </div>
      </header>

      {/* ---------------- Popular routes ---------------- */}
      <section id="strecken" className="border-t border-border bg-card/50">
        <div className="container py-14 md:py-24">
          <motion.div {...reveal} className="mb-6 flex items-end justify-between gap-6 md:mb-10">
            <div className="min-w-0">
              <h2 className="text-3xl font-bold md:text-4xl">Beliebte Strecken</h2>
              <p className="mt-2 text-muted-foreground">
                Feste Preise, transparent geteilt. Preis pro Person bei voll besetztem Taxi (4&nbsp;Plätze).
              </p>
            </div>
          </motion.div>

          <motion.div {...reveal}>
            <PopularRoutes routes={routes ?? []} isLoading={routesLoading} />
          </motion.div>
        </div>
      </section>

      {/* ---------------- How it works ---------------- */}
      <section id="so-funktionierts" className="border-t border-border">
        <div className="container py-14 md:py-24">
          <motion.h2 {...reveal} className="text-3xl font-bold md:text-4xl">
            So funktioniert's
          </motion.h2>
          <div className="mt-6 grid grid-cols-1 gap-3 md:mt-10 md:grid-cols-2 md:gap-4 lg:grid-cols-4">
            {[
              {
                icon: Sparkles,
                title: "Fahrt finden oder anbieten",
                text: "Wähle Strecke, Datum und Uhrzeit. Der Initiator legt die Fahrt an — alle anderen steigen mit einem Klick ein.",
              },
              {
                icon: HandCoins,
                title: "Festen Anteil zahlen",
                text: "Fester Streckenpreis, fair geteilt. Mitfahrer zahlen ihren Anteil plus 15 % Servicegebühr sicher per Karte — das Geld bleibt bis nach der Fahrt bei uns.",
              },
              {
                icon: PhoneCall,
                title: "Taxi wird bestellt",
                text: "Der Initiator ruft eine empfohlene Taxizentrale an und zahlt den Fahrer direkt — klassisch und zuverlässig.",
              },
              {
                icon: Users,
                title: "Fahren & auszahlen lassen",
                text: "Nach der Fahrt bekommt der Initiator alle Anteile automatisch aufs Konto. Fertig.",
              },
            ].map((step, i) => (
              <motion.div
                key={step.title}
                {...reveal}
                transition={{ ...reveal.transition, delay: i * 0.06 }}
                className="min-w-0 rounded-2xl border border-border/70 bg-card p-5 shadow-lift md:p-6"
              >
                {/* Phones: icon beside number + title, text full width below */}
                <div className="flex items-center gap-4 md:block">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent md:mb-4">
                    <step.icon className="h-5 w-5 text-accent-foreground" />
                  </div>
                  <div className="min-w-0">
                    <p className="mb-1 font-display text-xs font-bold text-muted-foreground md:mb-1.5">
                      0{i + 1}
                    </p>
                    <h3 className="font-display text-lg font-bold leading-snug md:mb-2">{step.title}</h3>
                  </div>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground md:mt-0">{step.text}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Trust / policy ---------------- */}
      <section className="border-t border-border bg-foreground text-background">
        <div className="container py-14 md:py-24">
          <div className="grid grid-cols-1 gap-10 md:grid-cols-2 md:items-center md:gap-12">
            <motion.div {...reveal}>
              <h2 className="text-3xl font-bold md:text-4xl">
                Dein Geld ist <span className="serif-accent text-accent">abgesichert</span>.
              </h2>
              <p className="mt-4 max-w-md text-background/70">
                Wir halten jede Zahlung treuhänderisch, bis die Fahrt stattgefunden
                hat. Klare Regeln für jeden Fall — ohne Kleingedrucktes.
              </p>
            </motion.div>
            <motion.ul {...reveal} className="space-y-4">
              {[
                ["Bis 24 h vor Abfahrt", "Kostenlos stornieren, volle Rückerstattung."],
                ["Initiator sagt ab", "Alle Mitfahrer erhalten ihr Geld vollständig zurück."],
                ["Fahrt fand nicht statt?", "Problem melden — die Auszahlung wird sofort pausiert und geprüft."],
                ["Auszahlung", "48 h nach der Fahrt automatisch auf das Konto des Initiators."],
              ].map(([title, text]) => (
                <li key={title} className="flex gap-3.5">
                  <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
                  <p className="text-sm leading-relaxed text-background/80">
                    <strong className="block text-background">{title}</strong>
                    {text}
                  </p>
                </li>
              ))}
            </motion.ul>
          </div>
        </div>
      </section>

      {/* ---------------- FAQ ---------------- */}
      <section className="border-t border-border">
        <div className="container max-w-3xl py-14 md:py-24">
          <motion.h2 {...reveal} className="mb-4 text-3xl font-bold md:mb-8 md:text-4xl">
            Häufige Fragen
          </motion.h2>
          <motion.div {...reveal}>
            {/* Native <details>: the answers are in the prerendered HTML (a closed
                Radix AccordionContent is not rendered at all). name="faq" keeps
                one answer open at a time in current browsers. */}
            <div className="w-full">
              {[
                [
                  "Wie wird der Preis berechnet?",
                  "Jede Strecke hat einen festen Gesamtpreis (z. B. Kiel ↔ Hamburg Airport: 150 €). Dieser wird durch die Anzahl der Plätze geteilt. Mitfahrer zahlen ihren Anteil plus 15 % Servicegebühr — der Initiator zahlt das Taxi und erhält die Anteile automatisch ausgezahlt.",
                ],
                [
                  "Was passiert, wenn ich stornieren muss?",
                  "Bis 24 Stunden vor Abfahrt kostenlos mit voller Rückerstattung. Danach wird der Betrag einbehalten und geht an den Initiator, der fest mit dir geplant hat.",
                ],
                [
                  "Was, wenn der Initiator absagt?",
                  "Sagt der Initiator rechtzeitig ab, kann ein Mitfahrer die Fahrt übernehmen — sonst wird sie aufgelöst und alle bekommen ihr Geld vollständig zurück. Bei kurzfristiger Absage gibt es zusätzlich einen Strike: Nach drei Strikes wird das Konto gesperrt.",
                ],
                [
                  "Wer bestellt das Taxi?",
                  "Der Initiator — ganz klassisch per Anruf bei einer unserer empfohlenen Taxizentralen. Tipp: Das Taxi aus der kleineren Stadt ist meist günstiger. Die Nummern stehen direkt auf der Fahrtseite.",
                ],
                [
                  "Wie sicher ist die Bezahlung?",
                  "Zahlungen laufen über Stripe (Karte, Apple Pay, Google Pay). Das Geld liegt bis 48 Stunden nach der Fahrt bei uns und wird erst dann an den Initiator ausgezahlt — bei Problemen wird die Auszahlung pausiert.",
                ],
              ].map(([q, a]) => (
                <details key={q} name="faq" className="group border-b">
                  <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-4 py-4 text-left font-display font-semibold transition-all hover:underline [&::-webkit-details-marker]:hidden">
                    {q}
                    <ChevronDown
                      className="h-4 w-4 shrink-0 transition-transform duration-200 group-open:rotate-180"
                      aria-hidden
                    />
                  </summary>
                  <p className="pb-4 text-sm leading-relaxed text-muted-foreground">{a}</p>
                </details>
              ))}
            </div>
          </motion.div>
        </div>
      </section>

      {/* ---------------- All airports and routes (crawlable links, stage A2) ---------------- */}
      <AllRoutesList />

      {/* ---------------- Final CTA ---------------- */}
      <section className="border-t border-border bg-card/50">
        <div className="container py-14 text-center md:py-24">
          <motion.div {...reveal}>
            <h2 className="mx-auto max-w-xl text-3xl font-bold md:text-5xl">
              Nächster Flug? <span className="serif-accent">Teil dir's.</span>
            </h2>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-center">
              <Button size="lg" className="w-full sm:w-auto" asChild>
                <Link to="/suche">Fahrten finden <ArrowRight /></Link>
              </Button>
              <Button size="lg" variant="outline" className="w-full sm:w-auto" asChild>
                <Link to="/fahrt-erstellen">Fahrt anbieten</Link>
              </Button>
            </div>
          </motion.div>
        </div>
      </section>

      <Footer />
    </div>
  );
};

export default Index;
