/**
 * Building blocks of the prerendered SEO pages. Semantic HTML first: one h1
 * per page, h2 sections with stable ids, <dl> fact boxes, real <table>s with
 * <caption>, <details> FAQs whose answers are in the HTML, real <a href>
 * links. No framer-motion, no opacity:0 and no window access during render:
 * every page reads completely without JavaScript and hydrates without diffs.
 *
 * Look: paper background, white cards with the soft `shadow-lift`, ink text
 * and buttons, taxi yellow only as a fill behind dark icons or text. One
 * typeface (Schibsted Grotesk), sentence case, 44 px touch targets.
 */
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CalendarClock, ChevronRight, Phone, Plus } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { ResponsiveTable } from "@/components/seo/ResponsiveTable";
import { createHref, directionLabel, searchHref, type Direction } from "@/components/seo/route-links";
import { formatPhoneDisplay, formatPhoneHref } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Crumb } from "@/seo/jsonld";
import type { Fact, NightRow, Source, TimetableSection } from "@/content/types";
import { exampleOutcomeText, FEE_PERCENT, formatEur, receiptExampleRows, receiptSeatPrice, SEAT_COUNTS } from "@/content/prices";
import { euroRange } from "@/content/template";
import type { RoutePricingSnap } from "@/content/snapshot";
import { DEMOCRATIC_BUFFER_PCT } from "@/lib/settlement-v2";
import { factText, formatDate, RECHECK_TEXT } from "@/content/template";
import type { RouteCompany, SnapRoute } from "@/content/snapshot";
import { TIMETABLE_DISCLAIMER } from "@/seo/markdown";

export { TIMETABLE_DISCLAIMER, searchHref, createHref };

// ------------------------------------------------------------------ frame

const WIDTH = { article: "max-w-3xl", wide: "max-w-5xl", full: "max-w-6xl" } as const;
export type PageWidth = keyof typeof WIDTH;

/** Page frame: Navbar, breadcrumb, content column, optional sticky bottom bar, Footer. */
export function SeoPage({
  crumbs,
  children,
  wide = false,
  width,
  bottomBar,
}: {
  crumbs: Crumb[];
  children: ReactNode;
  wide?: boolean;
  width?: PageWidth;
  /** Rendered at the end of <main>, e.g. a CSS-sticky action bar. */
  bottomBar?: ReactNode;
}) {
  // Scroll reset on navigation: src/components/ScrollToTop.tsx (mounted once in AppRoutes).
  const w = width ?? (wide ? "wide" : "article");
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex-1">
        <div className={cn("container pb-14 pt-2 md:pb-24 md:pt-6", WIDTH[w])}>
          {crumbs.length > 0 && <Breadcrumbs crumbs={crumbs} />}
          <article className="break-words">{children}</article>
        </div>
        {bottomBar}
      </main>
      <Footer />
    </div>
  );
}

/**
 * Visible breadcrumb; the same trail as the BreadcrumbList JSON-LD (catalog
 * entry). Wraps onto a second row when it does not fit (a 320px phone on a
 * route page): a sideways-scrolling row started at the left, so the current
 * page, the one crumb that matters, was the part cut off. Each crumb keeps
 * its 44px tap height; a single crumb never breaks inside.
 */
export function Breadcrumbs({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <nav aria-label="Brotkrumen">
      <ol className="flex flex-wrap items-center text-[13px] text-muted-foreground md:text-sm">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={c.path} className="flex min-w-0 items-center whitespace-nowrap">
              {i > 0 && <ChevronRight className="mx-1 h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden />}
              {last ? (
                <span aria-current="page" className="inline-flex h-11 items-center font-medium text-foreground">
                  {c.name}
                </span>
              ) : (
                <Link to={c.path} className="inline-flex h-11 items-center transition-colors hover:text-foreground">
                  {c.name}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function PageHeader({
  h1,
  eyebrow,
  children,
  className,
}: {
  h1: string;
  /** Small line above the h1, with a yellow dot. */
  eyebrow?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("pb-8 pt-3 md:pb-12 md:pt-6", className)}>
      {eyebrow && (
        <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-muted-foreground md:mb-4">
          <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-accent" />
          {eyebrow}
        </p>
      )}
      <h1 className="text-balance text-[2rem] font-bold leading-[1.08] tracking-tight sm:text-[2.5rem] md:text-5xl md:leading-[1.05]">
        {h1}
      </h1>
      {children && <div className="mt-5 space-y-4 md:mt-7">{children}</div>}
    </header>
  );
}

export function Section({
  id,
  heading,
  children,
  className,
}: {
  id?: string;
  heading?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={cn("scroll-mt-24 border-t border-border/80 py-10 md:py-14", className)}>
      {heading && (
        <h2 className="text-balance text-[1.625rem] font-bold leading-tight tracking-tight md:text-[2rem]">{heading}</h2>
      )}
      <div className={cn("space-y-5", heading && "mt-5 md:mt-6")}>{children}</div>
    </section>
  );
}

// ------------------------------------------------------------------ prose

/** German landline numbers as written in the content files, e.g. "0351 8571111", "0441 81114". */
const PHONE_RE = /\b0\d{2,4} \d{4,8}\b/g;

/**
 * Text with every phone number as an explicit tel: link. Explicit links
 * instead of iOS auto-detection (index.html also sets
 * format-detection=telephone=no), so Safari never rewrites the prerendered
 * text before hydration.
 */
export function WithPhoneLinks({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(PHONE_RE)) {
    const i = m.index ?? 0;
    if (i > last) parts.push(text.slice(last, i));
    parts.push(
      <a key={i} href={formatPhoneHref(m[0])} className="whitespace-nowrap underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground">
        {m[0]}
      </a>,
    );
    last = i + m[0].length;
  }
  if (last === 0) return <>{text}</>;
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

export function Paragraphs({
  items,
  t,
  lead = false,
}: {
  items: string[] | undefined;
  t: (s: string) => string;
  /** Answer-first intro under the h1: larger type. */
  lead?: boolean;
}) {
  if (!items?.length) return null;
  return (
    <>
      {items.map((p, i) => (
        <p
          key={i}
          className={
            lead
              ? "max-w-[42rem] text-[17px] leading-relaxed text-foreground/85 md:text-xl md:leading-relaxed"
              : "max-w-[42rem] text-base leading-relaxed text-foreground/85"
          }
        >
          <WithPhoneLinks text={t(p)} />
        </p>
      ))}
    </>
  );
}

/** Plain list (no bold labels): ProseSection.list, local tips, notes. */
export function ProseList({ items, t, muted = false }: { items: string[] | undefined; t: (s: string) => string; muted?: boolean }) {
  if (!items?.length) return null;
  return (
    <ul className={cn("max-w-[42rem] space-y-3 leading-relaxed", muted ? "text-[15px] text-muted-foreground" : "text-foreground/85")}>
      {items.map((l, i) => (
        <li key={i} className="relative pl-5">
          <span aria-hidden className="absolute left-0 top-[0.7em] h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-foreground/35" />
          {t(l)}
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ facts and sources

function sourceNumber(id: string): string {
  return id.replace(/^S/i, "");
}

function resolveSources(ids: string[] | undefined, sources: Source[]): Source[] {
  return (ids ?? []).map((id) => sources.find((s) => s.id === id)).filter((s): s is Source => Boolean(s));
}

/** "www.mvv-muenchen.de" → "mvv-muenchen.de" (deterministic on server and client). */
export function sourceHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** "Stand 12.12.2026 · Quellen 1, 3, 4": the numbers link to the sources (same numbers as the "Quellen" list). */
export function StandLine({
  stand,
  sourceIds,
  sources,
  className,
}: {
  stand?: string;
  sourceIds?: string[];
  sources: Source[];
  className?: string;
}) {
  const linked = resolveSources(sourceIds, sources);
  if (!stand && linked.length === 0) return null;
  return (
    <span className={cn("text-[13px] leading-relaxed text-muted-foreground", className)}>
      {stand && <>Stand {formatDate(stand)}</>}
      {linked.length > 0 && (
        <>
          {stand && " · "}
          {linked.length === 1 ? "Quelle" : "Quellen"}{" "}
          {linked.map((s, i) => (
            <Fragment key={s.id}>
              {i > 0 && ", "}
              <a
                href={s.url}
                rel="noopener"
                title={s.title}
                aria-label={`Quelle ${sourceNumber(s.id)}: ${s.title}`}
                className="underline decoration-foreground/30 underline-offset-2 hover:text-foreground hover:decoration-foreground"
              >
                {sourceNumber(s.id)}
              </a>
            </Fragment>
          ))}
        </>
      )}
    </span>
  );
}

/**
 * Stand line of a whole section, printed below its fact box. Left out when it
 * would only repeat the provenance of the last fact directly above it (same
 * Stand, same sources), so the reader does not see "Stand … · Quelle 7" twice
 * in a row.
 */
export function SectionStandLine({
  stand,
  sourceIds,
  facts,
  sources,
  className,
}: {
  stand?: string;
  sourceIds?: string[];
  facts?: Fact[];
  sources: Source[];
  className?: string;
}) {
  const last = facts?.[facts.length - 1];
  if (last && last.stand === stand) {
    const own = new Set(resolveSources(sourceIds, sources).map((s) => s.id));
    const above = new Set(resolveSources(last.sourceIds, sources).map((s) => s.id));
    if (own.size === above.size && [...own].every((id) => above.has(id))) return null;
  }
  return <StandLine stand={stand} sourceIds={sourceIds} sources={sources} className={className} />;
}

/** Fact box (<dl>). Facts that need a recheck print "wird geprüft" and hide their note. */
export function FactList({ facts, sources }: { facts: Fact[] | undefined; sources: Source[] }) {
  if (!facts?.length) return null;
  return (
    <dl className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-lift">
      {facts.map((f) => (
        <div
          key={f.id}
          className="border-t border-border/70 px-4 py-4 first:border-t-0 sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-6 sm:px-5"
        >
          <dt className="text-sm leading-snug text-muted-foreground">{f.label}</dt>
          <dd className="mt-1 sm:mt-0">
            <span className={cn("block text-[17px] font-semibold leading-snug", f.needsRecheck && "font-medium text-muted-foreground")}>
              <WithPhoneLinks text={factText(f)} />
            </span>
            {f.note && !f.needsRecheck && (
              <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">
                <WithPhoneLinks text={f.note} />
              </span>
            )}
            <StandLine stand={f.stand} sourceIds={f.sourceIds} sources={sources} className="mt-1.5 block" />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Numbered source list; the numbers match the links in every Stand line. */
export function SourcesList({ sources }: { sources: Source[] }) {
  if (!sources.length) return null;
  return (
    <ol className="space-y-4">
      {sources.map((s) => (
        <li key={s.id} id={`quelle-${s.id}`} className="flex gap-3 text-sm leading-relaxed">
          <span className="w-6 shrink-0 text-right font-semibold text-muted-foreground">{sourceNumber(s.id)}</span>
          <span className="min-w-0">
            <a
              href={s.url}
              rel="noopener"
              className="font-medium underline decoration-foreground/30 underline-offset-2 [overflow-wrap:anywhere] hover:decoration-foreground"
            >
              {s.title}
            </a>
            <span className="block text-muted-foreground">
              {sourceHost(s.url)}, abgerufen am {formatDate(s.accessed)}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

// ------------------------------------------------------------------ timetables

function NightTable({ rows, sources, caption }: { rows: NightRow[]; sources: Source[]; caption: ReactNode }) {
  const recheck = <span className="text-muted-foreground">{RECHECK_TEXT}</span>;
  return (
    <ResponsiveTable
      caption={caption}
      headLabel="Ziel"
      columns={[{ label: "Letzte Verbindung" }, { label: "Erste Verbindung" }, { label: "Lücke", className: "md:w-[22%]" }]}
      rows={rows.map((r) => ({
        key: r.destination,
        head: (
          <>
            <span className="block text-[16px]">{r.destination}</span>
            <StandLine stand={r.stand} sourceIds={r.sourceIds} sources={sources} className="mt-0.5 block font-normal" />
          </>
        ),
        cells: [
          r.needsRecheck ? recheck : r.last,
          r.needsRecheck ? recheck : r.first,
          r.needsRecheck ? recheck : (r.gap ?? "keine"),
        ],
      }))}
    />
  );
}

/** Fahrplan basis, Stand, sources and the disclaimer sentence that closes every timetable block. */
export function TimetableFooter({
  basis,
  stand,
  sourceIds,
  sources,
}: {
  basis?: string;
  stand?: string;
  sourceIds?: string[];
  sources: Source[];
}) {
  return (
    <div className="flex gap-3 rounded-2xl bg-secondary/70 p-4 text-sm leading-relaxed sm:p-5">
      <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 space-y-1">
        {basis && <p className="text-muted-foreground">Fahrplan: {basis}.</p>}
        <p>
          <StandLine stand={stand} sourceIds={sourceIds} sources={sources} />
        </p>
        <p className="font-semibold text-foreground">{TIMETABLE_DISCLAIMER}</p>
      </div>
    </div>
  );
}

/**
 * Timetable block: prose, facts, table, notes, then Fahrplan, Stand and
 * sources, always closed by the disclaimer sentence. `children` (e.g. the
 * direction CTA) follow as a separate element of the section.
 */
export function Timetable({
  id,
  fallbackHeading,
  block,
  sources,
  t,
  caption,
  children,
}: {
  id: string;
  fallbackHeading: string;
  block: TimetableSection;
  sources: Source[];
  t: (s: string) => string;
  caption?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Section id={id} heading={block.heading ?? fallbackHeading}>
      {block.needsRecheck && (
        <p className="max-w-[42rem] rounded-2xl border border-dashed border-border px-4 py-3 text-[15px] leading-relaxed text-muted-foreground">
          Die Zeiten für den neuen Fahrplan prüfen wir gerade. Bis dahin steht hier „{RECHECK_TEXT}“.
        </p>
      )}
      <Paragraphs items={block.paragraphs} t={t} />
      <FactList facts={block.facts} sources={sources} />
      {block.rows?.length ? (
        <NightTable rows={block.rows} sources={sources} caption={caption ?? "Letzte und erste Verbindung je Ziel"} />
      ) : null}
      <ProseList items={block.notes} t={t} muted />
      <TimetableFooter basis={block.timetableBasis} stand={block.stand} sourceIds={block.sourceIds} sources={sources} />
      {children}
    </Section>
  );
}

// ------------------------------------------------------------------ FAQ

/** FAQ with native <details>: the answers are in the prerendered HTML. */
export function FaqList({ items, name }: { items: { q: string; a: string }[]; name: string }) {
  if (!items.length) return null;
  return (
    <div className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/70 bg-card shadow-lift">
      {items.map((it) => (
        <details key={it.q} name={name} className="group">
          <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 px-4 py-4 text-left transition-colors hover:bg-secondary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5 [&::-webkit-details-marker]:hidden">
            <h3 className="text-[16px] font-semibold leading-snug">{it.q}</h3>
            <span
              aria-hidden
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary transition-transform duration-200 group-open:rotate-45"
            >
              <Plus className="h-4 w-4" />
            </span>
          </summary>
          <p className="max-w-[42rem] px-4 pb-5 text-[15px] leading-relaxed text-foreground/80 sm:px-5 sm:pr-16">
            <WithPhoneLinks text={it.a} />
          </p>
        </details>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ prices

/**
 * Receipt model (D2.E.2): per seat count what a rider pays today, what they
 * pay in the end if the taxi costs the Richtpreis, and the most they can ever
 * pay. Numbers from src/content/prices.ts (shared settlement math).
 */
export function SeatPriceTable({ pricing, dir, caption }: { pricing: RoutePricingSnap; dir: Direction; caption?: ReactNode }) {
  const rows = SEAT_COUNTS.map((n) => receiptSeatPrice(pricing, dir, n));
  // Short headers, tabular figures and tight padding keep four columns within
  // 288 px; the wrapper scrolls sideways instead of clipping "Höchstens".
  const num = "text-right tabular-nums";
  const cell = `${num} whitespace-nowrap`;
  return (
    <div className="overflow-x-auto rounded-2xl border border-border/70 bg-card shadow-lift">
      <table className="w-full border-collapse text-left text-[13px] min-[360px]:text-[14px] sm:text-[15px]">
        {caption && (
          <caption className="border-b border-border/70 px-3 py-3 text-left text-sm leading-snug text-muted-foreground sm:px-5">
            {caption}
          </caption>
        )}
        <thead>
          <tr className="border-b border-border/70 bg-secondary/40 text-[12px] text-muted-foreground sm:text-[13px]">
            <th scope="col" className="px-2.5 py-3 font-semibold sm:px-5">
              Plätze
            </th>
            <th scope="col" className={cn("px-1 py-3 font-semibold sm:px-2", num)}>
              Heute
              <span className="block font-normal">mit Puffer</span>
            </th>
            <th scope="col" className={cn("px-1 py-3 font-semibold sm:px-2", num)}>
              Voraus&shy;sichtlich
            </th>
            <th scope="col" className={cn("px-2.5 py-3 font-semibold sm:px-5", num)}>
              Höchstens
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.seats} className={cn("border-b border-border/60 align-top last:border-b-0", p.seats === 4 && "bg-accent/15")}>
              <th scope="row" className="px-2.5 py-3.5 font-semibold sm:px-5">
                {p.seats}
              </th>
              <td className={cn("px-1 py-3.5 font-semibold sm:px-2", cell)}>{formatEur(p.todayCents, "always")}</td>
              <td className={cn("px-1 py-3.5 sm:px-2", cell)}>{formatEur(p.expectedCents, "always")}</td>
              <td className={cn("px-2.5 py-3.5 sm:px-5", cell)}>{formatEur(p.maxCents, "always")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * One worked example in the PAngV order (D2.D7): "Heute zahlst du" is the
 * largest figure, "Voraussichtlich" right below, then the range, the
 * breakdown, the example table incl. the above-cap case and "Höchstens".
 */
export function PriceFormula({ pricing, dir, seats, label }: { pricing: RoutePricingSnap; dir: Direction; seats: number; label: string }) {
  const p = receiptSeatPrice(pricing, dir, seats);
  const rows = receiptExampleRows(pricing, dir, seats);
  return (
    <div className="rounded-2xl border border-border/70 bg-card p-4 shadow-lift sm:p-5">
      <p className="text-sm text-muted-foreground">
        {label}, {seats} Plätze, Richtpreis {formatEur(p.richtpreisCents)}
      </p>
      <div className="mt-2 flex items-baseline justify-between gap-4">
        <span className="font-semibold">Heute zahlst du</span>
        <span className="shrink-0 font-display text-2xl font-bold">{formatEur(p.todayCents, "always")}</span>
      </div>
      <div className="mt-1 flex items-baseline justify-between gap-4 text-[15px]">
        <span>Voraussichtlich zahlst du am Ende</span>
        <span className="shrink-0">{formatEur(p.expectedCents, "always")}</span>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Laut unserer Recherche kostet das Taxi auf dieser Strecke etwa {euroRange(p.fareLowCents, p.fareHighCents)}, für dich
        also etwa {euroRange(p.rangeLowCents, p.rangeHighCents, "always")}.
      </p>
      <dl className="mt-3 border-t border-border/70 pt-2">
        {(
          [
            [`Anteil am Richtpreis (÷ ${seats} Plätze)`, formatEur(p.seatCents, "always")],
            [`plus ${FEE_PERCENT} % Servicegebühr`, formatEur(p.feeCents, "always")],
            [`plus ${DEMOCRATIC_BUFFER_PCT} % Puffer, kommt zurück, wenn er nicht gebraucht wird`, formatEur(p.bufferCents, "always")],
          ] as [string, string][]
        ).map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4 py-1 text-[15px]">
            <dt className="min-w-0 text-muted-foreground">{k}</dt>
            <dd className="shrink-0">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 border-t border-border/70 pt-3 font-semibold">So rechnen wir ab</p>
      <dl className="mt-1">
        {rows.map((r) => (
          <div key={r.fareCents} className="grid gap-x-3 py-1 text-[15px] min-[375px]:grid-cols-[minmax(0,8.5rem)_1fr]">
            <dt className="text-muted-foreground">Taxi kostet {formatEur(r.fareCents)}</dt>
            <dd>{exampleOutcomeText(r)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 border-t border-border/70 pt-3 text-sm leading-relaxed">
        Kostet das Taxi mehr als {formatEur(p.capCents)}, teilen alle den Mehrbetrag zu gleichen Teilen, bis zur Höchstgrenze von{" "}
        {formatEur(p.maxFareCents)}. Höchstens zahlst du {formatEur(p.maxCents, "always")}.
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ taxi companies

/** Recommended taxi companies, city side first (the "Kieler Prinzip"), each with a 48 px tel: button. */
export function CompanyList({ companies, route }: { companies: RouteCompany[]; route?: SnapRoute }) {
  if (!companies.length) {
    return <p className="text-foreground/85">Für diese Strecke ist gerade keine Taxizentrale hinterlegt.</p>;
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {companies.map((c) => (
        <li key={c.id} className="flex flex-col rounded-2xl border border-border/70 bg-card p-4 shadow-lift sm:p-5">
          {route && (
            <p className="text-[13px] font-medium text-muted-foreground">
              {c.side === "city" ? `Taxi aus ${route.city.name}` : `Taxi aus ${route.hub.city_name}, Flughafenseite`}
            </p>
          )}
          <h3 className="mt-0.5 text-lg font-bold leading-snug">{c.name}</h3>
          <a
            href={formatPhoneHref(c.phone)}
            className="mt-4 inline-flex h-12 items-center justify-center gap-2 self-start rounded-full border border-foreground/15 px-5 font-semibold transition-colors hover:border-foreground active:scale-[0.98]"
            aria-label={`${c.name} anrufen: ${formatPhoneDisplay(c.phone)}`}
          >
            <Phone className="h-4 w-4" aria-hidden />
            {formatPhoneDisplay(c.phone)}
          </a>
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ CTAs

/** One direction of a route: label, per-person price, "Fahrt finden" and "Fahrt anbieten". */
export function RouteCtas({ route, direction }: { route: SnapRoute; direction: Direction }) {
  const label = directionLabel(route, direction);
  const p4 = receiptSeatPrice(route.pricing, direction, 4);
  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-border/70 bg-card p-4 shadow-lift sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <p className="min-w-0 font-semibold leading-snug">
        {label}
        <span className="block text-sm font-normal text-muted-foreground">
          Richtpreis {formatEur(p4.richtpreisCents)}, zu viert heute {formatEur(p4.todayCents, "always")}, voraussichtlich{" "}
          {formatEur(p4.expectedCents, "always")} pro Person
        </span>
      </p>
      <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex">
        <Button asChild>
          <Link to={searchHref(route, direction)} aria-label={`Fahrt finden: ${label}`}>
            Fahrt finden
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link to={createHref(route, direction)} aria-label={`Fahrt anbieten: ${label}`}>
            Fahrt anbieten
          </Link>
        </Button>
      </div>
    </div>
  );
}

/** Closing line of a page: editorial Stand. */
export function PageStand({ children }: { children: ReactNode }) {
  return <p className="border-t border-border/80 pt-6 text-sm leading-relaxed text-muted-foreground">{children}</p>;
}
