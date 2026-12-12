/**
 * Building blocks for the prerendered SEO pages (skeleton templates; stage B
 * polishes the design). Semantic HTML first: one h1 per page, sections with
 * ids, <dl> fact boxes, tables, <details> FAQs whose answers are in the HTML,
 * real <a href> links. No framer-motion and no opacity:0: the pages must read
 * fully without JavaScript.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, Phone } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { formatPhoneDisplay, formatPhoneHref } from "@/lib/format";
import type { Crumb } from "@/seo/jsonld";
import type { Fact, NightRow, Source, TimetableSection } from "@/content/types";
import { FEE_PERCENT, formatEur, seatPrices } from "@/content/prices";
import { factText, formatDate, RECHECK_TEXT } from "@/content/template";
import type { RouteCompany, SnapRoute } from "@/content/snapshot";
import { TIMETABLE_DISCLAIMER } from "@/seo/markdown";

export { TIMETABLE_DISCLAIMER };

/** Page frame: Navbar, breadcrumb, content column, Footer. */
export function SeoPage({ crumbs, children, wide = false }: { crumbs: Crumb[]; children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex-1">
        <div className={`container ${wide ? "max-w-5xl" : "max-w-3xl"} py-6 md:py-10`}>
          {crumbs.length > 0 && <Breadcrumbs crumbs={crumbs} />}
          <article className="break-words max-sm:hyphens-auto">{children}</article>
        </div>
      </main>
      <Footer />
    </div>
  );
}

export function Breadcrumbs({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <nav aria-label="Brotkrumennavigation" className="mb-5 text-sm text-muted-foreground">
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={c.path} className="flex items-center gap-1.5">
              {last ? (
                <span aria-current="page" className="text-foreground">
                  {c.name}
                </span>
              ) : (
                <>
                  <Link to={c.path} className="inline-flex min-h-[44px] items-center underline-offset-4 hover:underline">
                    {c.name}
                  </Link>
                  <span aria-hidden>›</span>
                </>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function PageHeader({ h1, children }: { h1: string; children?: ReactNode }) {
  return (
    <header className="space-y-4 pb-6">
      <h1 className="font-display text-3xl font-bold leading-tight md:text-4xl">{h1}</h1>
      {children}
    </header>
  );
}

export function Section({ id, heading, children }: { id?: string; heading?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-border py-8">
      {heading && <h2 className="mb-4 font-display text-2xl font-bold">{heading}</h2>}
      <div className="space-y-4">{children}</div>
    </section>
  );
}

export function Paragraphs({ items, t }: { items: string[] | undefined; t: (s: string) => string }) {
  if (!items?.length) return null;
  return (
    <>
      {items.map((p, i) => (
        <p key={i} className="text-base leading-relaxed">
          {t(p)}
        </p>
      ))}
    </>
  );
}

/** Plain bullet list for ProseSection.list (no bold labels). */
export function ProseList({ items, t }: { items: string[] | undefined; t: (s: string) => string }) {
  if (!items?.length) return null;
  return (
    <ul className="list-disc space-y-2 pl-5 leading-relaxed">
      {items.map((l, i) => (
        <li key={i}>{t(l)}</li>
      ))}
    </ul>
  );
}

/** "Stand 12.12.2026 · Quellen [1] [3]" with real links to the sources. */
export function StandLine({ stand, sourceIds, sources }: { stand?: string; sourceIds?: string[]; sources: Source[] }) {
  const linked = (sourceIds ?? [])
    .map((id) => sources.find((s) => s.id === id))
    .filter((s): s is Source => Boolean(s));
  return (
    <span className="text-sm text-muted-foreground">
      {stand && <>Stand {formatDate(stand)}</>}
      {linked.length > 0 && (
        <>
          {stand && " · "}
          {linked.length === 1 ? "Quelle" : "Quellen"}{" "}
          {linked.map((s, i) => (
            <span key={s.id}>
              {i > 0 && " "}
              <a href={s.url} title={s.title} rel="noopener" className="underline underline-offset-2">
                [{s.id.replace(/^S/, "")}]
              </a>
            </span>
          ))}
        </>
      )}
    </span>
  );
}

/** Fact box (<dl>). Facts that need a recheck print "wird geprüft". */
export function FactList({ facts, sources }: { facts: Fact[] | undefined; sources: Source[] }) {
  if (!facts?.length) return null;
  return (
    <dl className="divide-y divide-border rounded-2xl border border-border">
      {facts.map((f) => (
        <div key={f.id} className="grid gap-1 p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-4">
          <dt className="font-semibold">{f.label}</dt>
          <dd className="space-y-1">
            <span className="block">
              {factText(f)}
              {f.note && !f.needsRecheck && <span className="text-muted-foreground"> ({f.note})</span>}
            </span>
            <StandLine stand={f.stand} sourceIds={f.sourceIds} sources={sources} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function NightTable({ rows, sources }: { rows: NightRow[]; sources: Source[] }) {
  return (
    <div className="-mx-1 overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="py-2 pr-3 font-semibold">Ziel</th>
            <th scope="col" className="py-2 pr-3 font-semibold">Letzte Verbindung</th>
            <th scope="col" className="py-2 pr-3 font-semibold">Erste Verbindung</th>
            <th scope="col" className="py-2 font-semibold">Lücke</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.destination} className="border-b border-border align-top">
              <th scope="row" className="py-3 pr-3 font-semibold">
                {r.destination}
                <span className="mt-1 block font-normal">
                  <StandLine stand={r.stand} sourceIds={r.sourceIds} sources={sources} />
                </span>
              </th>
              <td className="py-3 pr-3">{r.needsRecheck ? RECHECK_TEXT : r.last}</td>
              <td className="py-3 pr-3">{r.needsRecheck ? RECHECK_TEXT : r.first}</td>
              <td className="py-3">{r.needsRecheck ? RECHECK_TEXT : (r.gap ?? "keine")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Timetable block: prose, facts, table, notes, then the Fahrplan/Stand line
 * and always the disclaimer sentence.
 */
export function Timetable({
  id,
  fallbackHeading,
  block,
  sources,
  t,
  children,
}: {
  id: string;
  fallbackHeading: string;
  block: TimetableSection;
  sources: Source[];
  t: (s: string) => string;
  children?: ReactNode;
}) {
  return (
    <Section id={id} heading={block.heading ?? fallbackHeading}>
      <Paragraphs items={block.paragraphs} t={t} />
      <FactList facts={block.facts} sources={sources} />
      {block.rows?.length ? <NightTable rows={block.rows} sources={sources} /> : null}
      {block.notes?.length ? (
        <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed">
          {block.notes.map((n, i) => (
            <li key={i}>{t(n)}</li>
          ))}
        </ul>
      ) : null}
      <p className="text-sm text-muted-foreground">
        Fahrplan: {block.timetableBasis}.{" "}
        <StandLine stand={block.stand} sourceIds={block.sourceIds} sources={sources} />
      </p>
      <p className="text-sm font-semibold">{TIMETABLE_DISCLAIMER}</p>
      {children}
    </Section>
  );
}

/** FAQ with native <details>: answers are in the prerendered HTML. */
export function FaqList({ items, name }: { items: { q: string; a: string }[]; name: string }) {
  if (!items.length) return null;
  return (
    <div>
      {items.map((it) => (
        <details key={it.q} name={name} className="group border-b border-border">
          <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-4 py-4 text-left font-display font-semibold [&::-webkit-details-marker]:hidden">
            <h3 className="text-base font-semibold">{it.q}</h3>
            <ChevronDown className="h-4 w-4 shrink-0 transition-transform duration-200 group-open:rotate-180" aria-hidden />
          </summary>
          <p className="pb-4 leading-relaxed text-muted-foreground">{it.a}</p>
        </details>
      ))}
    </div>
  );
}

export function SourcesList({ sources }: { sources: Source[] }) {
  if (!sources.length) return null;
  return (
    <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed">
      {sources.map((s) => (
        <li key={s.id} id={`quelle-${s.id}`}>
          <a href={s.url} rel="noopener" className="underline underline-offset-2">
            {s.title}
          </a>
          , abgerufen am {formatDate(s.accessed)}
        </li>
      ))}
    </ol>
  );
}

/** Fixed price split for 2/3/4 seats (src/lib/pricing.ts), plus "allein". */
export function SeatPriceTable({ fixedPriceCents, caption }: { fixedPriceCents: number; caption?: string }) {
  const rows = seatPrices(fixedPriceCents);
  return (
    <div className="-mx-1 overflow-x-auto">
      <table className="w-full min-w-[480px] border-collapse text-left text-sm">
        {caption && <caption className="pb-2 text-left text-muted-foreground">{caption}</caption>}
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="py-2 pr-3 font-semibold">Plätze</th>
            <th scope="col" className="py-2 pr-3 font-semibold">Platzpreis</th>
            <th scope="col" className="py-2 pr-3 font-semibold">Mitfahrer zahlt (inkl. {FEE_PERCENT}&nbsp;%)</th>
            <th scope="col" className="py-2 font-semibold">Initiator trägt netto</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-border">
            <th scope="row" className="py-3 pr-3 font-semibold">allein</th>
            <td className="py-3 pr-3">{formatEur(fixedPriceCents)}</td>
            <td className="py-3 pr-3">–</td>
            <td className="py-3">{formatEur(fixedPriceCents, "always")}</td>
          </tr>
          {rows.map((p) => (
            <tr key={p.seats} className="border-b border-border">
              <th scope="row" className="py-3 pr-3 font-semibold">{p.seats}</th>
              <td className="py-3 pr-3">{formatEur(p.seatCents, "always")}</td>
              <td className="py-3 pr-3 font-semibold">{formatEur(p.riderCents, "always")}</td>
              <td className="py-3">{formatEur(p.initiatorNetCents, "always")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CompanyList({ companies }: { companies: RouteCompany[] }) {
  if (!companies.length) return <p>Für diese Strecke ist gerade keine Taxizentrale hinterlegt.</p>;
  return (
    <ul className="divide-y divide-border rounded-2xl border border-border">
      {companies.map((c) => (
        <li key={c.id} className="space-y-2 p-4">
          <p className="font-semibold">
            {c.name}
            {c.side === "hub" && <span className="font-normal text-muted-foreground"> (Flughafenseite)</span>}
          </p>
          {c.description && <p className="text-sm leading-relaxed text-muted-foreground">{c.description}</p>}
          <a
            href={formatPhoneHref(c.phone)}
            className="inline-flex min-h-[44px] items-center gap-2 font-semibold underline-offset-4 hover:underline"
          >
            <Phone className="h-4 w-4" aria-hidden />
            {formatPhoneDisplay(c.phone)}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Deep links into the app with the route and direction preselected. */
export function searchHref(r: SnapRoute, direction: "from_hub" | "to_hub"): string {
  return `/suche?route=${r.id}&richtung=${direction}`;
}
export function createHref(r: SnapRoute, direction: "from_hub" | "to_hub"): string {
  return `/fahrt-erstellen?route=${r.id}&richtung=${direction}`;
}

export function RouteCtas({ route, direction }: { route: SnapRoute; direction: "from_hub" | "to_hub" }) {
  const label = direction === "from_hub" ? `${route.hub.name} → ${route.city.name}` : `${route.city.name} → ${route.hub.name}`;
  return (
    <div className="flex flex-col gap-3 sm:flex-row" aria-label={label}>
      <Button asChild variant="accent">
        <Link to={searchHref(route, direction)}>Fahrt suchen: {label}</Link>
      </Button>
      <Button asChild variant="outline">
        <Link to={createHref(route, direction)}>Fahrt anlegen</Link>
      </Button>
    </div>
  );
}

/** Key numbers of a route as a <dl>: fixed price, per person for 4, km, minutes. */
export function RouteKeyFacts({ route }: { route: SnapRoute }) {
  const p4 = seatPrices(route.fixedPriceCents).find((p) => p.seats === 4)!;
  const items: [string, string][] = [
    ["Festpreis fürs ganze Taxi", formatEur(route.fixedPriceCents)],
    ["Pro Mitfahrer zu viert, inkl. Gebühr", formatEur(p4.riderCents, "always")],
    ["Strecke", route.distanceKm == null ? RECHECK_TEXT : `${route.distanceKm} km`],
    ["Fahrzeit", `etwa ${route.durationMin} Minuten`],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3">
      {items.map(([k, v]) => (
        <div key={k} className="rounded-2xl border border-border p-4">
          <dt className="text-sm text-muted-foreground">{k}</dt>
          <dd className="mt-1 font-display text-xl font-bold">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
