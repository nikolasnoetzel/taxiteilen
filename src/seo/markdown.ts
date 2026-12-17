/**
 * Markdown versions of the pages, for llms-full.txt. Built from the same
 * data as the templates (page-data, prices, content files), never from HTML.
 */
import { absoluteUrl } from "@/config/site";
import { formatPhoneDisplay } from "@/lib/format";
import { airportPageData, type AirportPageData, type RoutePageData } from "@/content/page-data";
import type { Fact, NightRow, ProseSection, Source, TimetableSection } from "@/content/types";
import { exampleOutcomeText, FEE_PERCENT, formatEur, receiptExampleRows, receiptSeatPrice, SEAT_COUNTS, type Direction } from "@/content/prices";
import type { RoutePricingSnap } from "@/content/snapshot";
import { factText, fill, formatDate, RECHECK_TEXT } from "@/content/template";
import howItWorks from "@/content/pages/so-funktionierts";
import faqPage from "@/content/pages/faq";
import about from "@/content/pages/ueber-uns";
import nightGuide from "@/content/pages/nachtguide";
import { getSnapRoute } from "@/content/snapshot";
import { nightGuideRows } from "@/content/night-guide";

export const TIMETABLE_DISCLAIMER = "Baustellen und Ausfälle prüfst du am Reisetag in der Fahrplanauskunft.";

/**
 * Link to another page only while it is indexable: llms-full.txt, like
 * llms.txt and sitemap.xml, never points crawlers at noindex pages. A page
 * that is not indexable yet is named in plain text.
 */
const mdLink = (label: string, path: string, indexable: boolean) =>
  indexable ? `[${label}](${absoluteUrl(path)})` : label;

const plain = (s: string) => s.replace(/ /g, " ");

function factLines(facts: Fact[] | undefined, sources: Source[]): string[] {
  return (facts ?? []).map((f) => {
    const src = f.sourceIds
      .map((id) => sources.find((s) => s.id === id))
      .filter(Boolean)
      .map((s) => `[${s!.id}](${s!.url})`)
      .join(", ");
    const note = f.note && !f.needsRecheck ? ` (${f.note})` : "";
    return `- ${f.label}: ${factText(f)}${note}. Stand ${formatDate(f.stand)}${src ? `, Quelle ${src}` : ""}`;
  });
}

function rowsTable(rows: NightRow[] | undefined): string[] {
  if (!rows?.length) return [];
  return [
    "| Ziel | Letzte Verbindung | Erste Verbindung | Lücke |",
    "|---|---|---|---|",
    ...rows.map((r) =>
      r.needsRecheck
        ? `| ${r.destination} | ${RECHECK_TEXT} | ${RECHECK_TEXT} | ${RECHECK_TEXT} |`
        : `| ${r.destination} | ${r.last} | ${r.first} | ${r.gap ?? "keine"} |`,
    ),
  ];
}

function section(heading: string | undefined, s: ProseSection | undefined, t: (x: string) => string, sources: Source[]): string[] {
  if (!s) return [];
  return [
    `## ${heading ?? s.heading ?? ""}`.trim(),
    "",
    ...s.paragraphs.map((p) => `${t(p)}\n`),
    ...factLines(s.facts, sources),
  ];
}

function timetable(heading: string, b: TimetableSection | undefined, t: (x: string) => string, sources: Source[]): string[] {
  if (!b) return [];
  return [
    `## ${b.heading ?? heading}`,
    "",
    ...b.paragraphs.map((p) => `${t(p)}\n`),
    ...factLines(b.facts, sources),
    ...rowsTable(b.rows),
    "",
    ...(b.notes ?? []).map((n) => `${t(n)}\n`),
    `Fahrplan: ${b.timetableBasis}. Stand ${formatDate(b.stand)}. ${TIMETABLE_DISCLAIMER}`,
    "",
  ];
}

function sourcesBlock(sources: Source[]): string[] {
  if (!sources.length) return [];
  return ["## Quellen", "", ...sources.map((s) => `- ${s.id}: [${s.title}](${s.url}), abgerufen am ${formatDate(s.accessed)}`), ""];
}

function priceTable(pricing: RoutePricingSnap, dir: Direction): string[] {
  const rows = SEAT_COUNTS.map((n) => receiptSeatPrice(pricing, dir, n));
  return [
    `| Plätze | Heute zahlst du (inkl. ${FEE_PERCENT} % Gebühr und Puffer) | Voraussichtlich | Höchstens |`,
    "|---|---|---|---|",
    ...rows.map((p) => `| ${p.seats} | ${formatEur(p.todayCents, "always")} | ${formatEur(p.expectedCents, "always")} | ${formatEur(p.maxCents, "always")} |`),
  ];
}

function exampleTable(pricing: RoutePricingSnap, dir: Direction): string[] {
  return [
    "| Taxi kostet laut Beleg | Ergebnis bei vier Plätzen |",
    "|---|---|",
    ...receiptExampleRows(pricing, dir, 4).map((o) => `| ${formatEur(o.fareCents)} | ${exampleOutcomeText(o)} |`),
  ];
}

export function routeMarkdown(d: RoutePageData, h1: string): string {
  const r = d.snap;
  const c = d.content;
  const sources = c?.sources ?? [];
  const lines: string[] = [`# ${h1}`, "", `URL: ${absoluteUrl(r.path)}`, ""];
  if (c) lines.push(...c.intro.map((p) => `${d.t(p)}\n`));
  lines.push(
    "## Preise",
    "",
    d.t(
      "Richtpreis fürs ganze Taxi: {richtpreis_both}. {distance_km} km, etwa {duration_min} Minuten. Die Strecke gilt in beide Richtungen: vom {hub_name} nach {city_name} und von {city_name} zum Flughafen.",
    ),
    "",
    "Vom Flughafen:",
    "",
    ...priceTable(r.pricing, "from_hub"),
    "",
    "Zum Flughafen:",
    "",
    ...priceTable(r.pricing, "to_hub"),
    "",
    ...exampleTable(r.pricing, "to_hub"),
    "",
    d.t(
      "Der Initiator zahlt den Fahrer und lädt den Beleg hoch. Abgerechnet wird der echte Preis laut Beleg, zu gleichen Teilen für alle Plätze, auch den des Initiators. Wird das Taxi teurer als der Puffer abdeckt, zahlen alle den Mehrbetrag zu gleichen Teilen, höchstens bis zum {topup_limit}n des Richtpreises.",
    ),
    "",
  );
  if (c?.facts.length) lines.push("## Auf einen Blick", "", ...factLines(c.facts, sources), "");
  if (c) {
    lines.push(...timetable(`Vom Flughafen nach ${r.city.name}`, c.fromHub, d.t, sources));
    lines.push(...timetable(`Von ${r.city.name} zum Flughafen`, c.toHub, d.t, sources));
    lines.push(...section(undefined, c.taxiContext, d.t, sources), "");
    lines.push(...section(undefined, c.meetingPoint, d.t, sources), "");
  }
  if (r.companies.length) {
    lines.push(
      "## Taxizentralen",
      "",
      ...r.companies.map((co) => `- ${co.name}: ${formatPhoneDisplay(co.phone)}${co.side === "hub" ? " (Flughafenseite)" : ""}`),
      "",
    );
  }
  if (c?.faq.length) {
    lines.push("## Häufige Fragen", "");
    for (const f of c.faq) lines.push(`### ${d.t(f.q)}`, "", d.t(f.a), "");
  }
  lines.push(...sourcesBlock(sources));
  lines.push(`Stand: ${formatDate(d.lastmod)}`);
  return plain(lines.join("\n")).replace(/\n{3,}/g, "\n\n");
}

export function airportMarkdown(d: AirportPageData, h1: string): string {
  const c = d.content;
  const sources = c?.sources ?? [];
  const lines: string[] = [`# ${h1}`, "", `URL: ${absoluteUrl(d.snap.path)}`, ""];
  if (c) lines.push(...c.intro.map((p) => `${d.t(p)}\n`));
  lines.push(
    "## Strecken",
    "",
    `| Strecke | Richtpreis vom Flughafen | pro Person voraussichtlich bei 2 / 3 / 4 Plätzen | km | Minuten |`,
    "|---|---|---|---|---|",
    ...d.routes.map((rd) => {
      const ps = SEAT_COUNTS.map((n) => formatEur(receiptSeatPrice(rd.snap.pricing, "from_hub", n).expectedCents, "always")).join(" / ");
      const rp = receiptSeatPrice(rd.snap.pricing, "from_hub", 4).richtpreisCents;
      return `| ${mdLink(`${rd.snap.hub.name} ↔ ${rd.snap.city.name}`, rd.snap.path, rd.gate.indexable)} | ${formatEur(rp)} | ${ps} | ${rd.snap.distanceKm ?? RECHECK_TEXT} | ${rd.snap.durationMin} |`;
    }),
    "",
  );
  if (c) {
    if (c.facts.length) lines.push("## Auf einen Blick", "", ...factLines(c.facts, sources), "");
    lines.push(...section(undefined, c.taxiCost, d.t, sources), "");
    lines.push(...timetable("Nachts ankommen", c.night, d.t, sources));
    lines.push(...section(undefined, c.meetingPoint, d.t, sources), "");
    if (c.faq.length) {
      lines.push("## Häufige Fragen", "");
      for (const f of c.faq) lines.push(`### ${d.t(f.q)}`, "", d.t(f.a), "");
    }
    lines.push(...sourcesBlock(sources));
  }
  lines.push(`Stand: ${formatDate(d.lastmod)}`);
  return plain(lines.join("\n")).replace(/\n{3,}/g, "\n\n");
}

export function routesIndexMarkdown(h1: string, airports: AirportPageData[]): string {
  const lines = [`# ${h1}`, "", "Richtpreis fürs ganze Taxi, dahinter der voraussichtliche Preis pro Person bei vier Plätzen inklusive Servicegebühr, abgerechnet nach Beleg. Jede Strecke gilt in beide Richtungen.", ""];
  for (const a of airports) {
    lines.push(`## ${mdLink(`${a.snap.hub.name} (${a.snap.code})`, a.snap.path, a.gate.indexable)}`, "");
    for (const rd of a.routes) {
      lines.push(`- ${mdLink(rd.snap.city.name, rd.snap.path, rd.gate.indexable)}: ${rd.t("Richtpreis {richtpreis_both} · zu viert ca. {p4_expected} pro Person · {distance_km} km · etwa {duration_min} Min.")}`);
    }
    lines.push("");
  }
  return plain(lines.join("\n"));
}

const g = (s: string) => fill(s, { where: "global markdown" });

export function globalMarkdown(kind: "how" | "faq" | "about" | "guide"): string {
  const lines: string[] = [];
  if (kind === "how") {
    const c = howItWorks;
    lines.push(`# ${g(c.seo.h1)}`, "", ...c.intro.map(g), "");
    c.steps.forEach((s, i) => lines.push(`${i + 1}. ${s.title}: ${g(s.text)}`));
    lines.push("");
    const ex = getSnapRoute(c.exampleRouteKey);
    for (const s of c.sections) {
      lines.push(`## ${s.heading}`, "", ...s.paragraphs.map((p) => `${g(p)}\n`));
      if (s.id === "preis" && ex) lines.push(...priceTable(ex.pricing, "to_hub"), "", ...exampleTable(ex.pricing, "to_hub"), "");
      if (s.list) lines.push(...s.list.map((l) => `- ${g(l)}`), "");
    }
  } else if (kind === "faq") {
    const c = faqPage;
    lines.push(`# ${g(c.seo.h1)}`, "", ...c.intro.map(g), "");
    for (const grp of c.groups) {
      lines.push(`## ${grp.heading}`, "");
      for (const it of grp.items) lines.push(`### ${g(it.q)}`, "", g(it.a), "");
    }
  } else if (kind === "about") {
    const c = about;
    lines.push(`# ${g(c.seo.h1)}`, "", ...c.intro.map(g), "");
    for (const s of c.sections) lines.push(`## ${s.heading}`, "", ...s.paragraphs.map((p) => `${g(p)}\n`));
  } else {
    const c = nightGuide;
    lines.push(`# ${g(c.seo.h1)}`, "", ...c.intro.map(g), "");
    for (const s of c.before) lines.push(`## ${s.heading}`, "", ...s.paragraphs.map((p) => `${g(p)}\n`));
    lines.push("## Letzte und erste Verbindung je Flughafen", "", "| Flughafen | Ziel | Letzte Verbindung | Erste Verbindung | Stand |", "|---|---|---|---|---|");
    for (const r of nightGuideRows()) {
      const airportPath = r.href.split("#")[0];
      const indexable = airportPageData(airportPath.split("/")[2] ?? "")?.gate.indexable ?? false;
      const name = indexable ? `[${r.airportName}](${absoluteUrl(r.href)})` : r.airportName;
      lines.push(
        r.needsRecheck
          ? `| ${name} | ${r.destination} | ${RECHECK_TEXT} | ${RECHECK_TEXT} | |`
          : `| ${name} | ${r.destination} | ${r.last} | ${r.first} | ${formatDate(r.stand ?? "")} |`,
      );
    }
    lines.push("", TIMETABLE_DISCLAIMER, "");
    for (const s of c.after) lines.push(`## ${s.heading}`, "", ...s.paragraphs.map((p) => `${g(p)}\n`));
  }
  return plain(lines.join("\n")).replace(/\n{3,}/g, "\n\n");
}
