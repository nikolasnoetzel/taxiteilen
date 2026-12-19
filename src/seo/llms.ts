/**
 * /llms.txt and /llms-full.txt (tech-plan §4.12). Indexable pages only; every
 * number comes from the snapshot and src/lib/pricing.ts via the catalog.
 */
import { SITE_URL, absoluteUrl } from "@/config/site";
import type { PageEntry } from "@/content/catalog";
import { fill, formatDate } from "@/content/template";
import { SNAPSHOT_DATE } from "@/content/snapshot";

const g = (s: string) => fill(s, { where: "llms.txt" }).replace(/\u00a0/g, " ");

function intro(): string[] {
  return [
    "# TaxiTeilen",
    "",
    g(
      "> Plattform zum Teilen von Flughafen-Taxis in Deutschland. Ein Initiator legt die Fahrt an, bestellt das Taxi und zahlt es; Mitfahrer zahlen ihren Anteil am Richtpreis plus {fee_percent} Servicegebühr und {buffer_percent} Puffer vorab über die Plattform. Nach der Fahrt wird der echte Taxipreis laut Beleg zu gleichen Teilen auf alle Plätze verteilt, auch den des Initiators; der nicht gebrauchte Puffer wird erstattet, ein höherer Preis wird bis zum {topup_limit}n des Richtpreises nachbelastet. Der Initiator erhält die Anteile frühestens 48 Stunden nach der Fahrt. {airports_count} Flughäfen, {routes_count} Strecken, jede in beide Richtungen.",
    ),
    "",
    `Base URL: ${SITE_URL}`,
    `Stand der Preise: ${formatDate(SNAPSHOT_DATE)}`,
    "",
    g(
      "Preisformel: Anteil = Richtpreis der Strecke geteilt durch die angebotenen Plätze (2 bis 8). Vorab zahlen Mitfahrer Anteil plus {fee_percent} Gebühr plus {buffer_percent} Puffer; am Ende Taxipreis laut Beleg geteilt durch die Plätze plus {fee_percent} Gebühr. Beispiel Kiel → {HAM:kiel.hub_name}: Richtpreis {HAM:kiel.richtpreis_to_hub}, zu viert heute {HAM:kiel.p4_today}, voraussichtlich {HAM:kiel.p4_expected}, höchstens {HAM:kiel.p4_max} pro Person.",
    ),
    "Regeln: kostenlose Stornierung bis 24 Stunden vor der Abfahrt; sagt der Initiator ab und übernimmt niemand, bekommen alle ihr Geld zurück; Anlegen und Buchen bis 60 Minuten vor der Abfahrt. TaxiTeilen ist kein Taxiunternehmen.",
    "Betreiber: NMLN Verwaltung GmbH, Leopoldstraße 20, 80802 München; Sitz Kiel, HRB 26289 KI, Amtsgericht Kiel.",
    "",
  ];
}

const link = (e: PageEntry, label?: string) => `- [${label ?? e.h1}](${absoluteUrl(e.path)}): ${e.llmsSummary.replace(/\u00a0/g, " ")}`;

export function renderLlmsTxt(entries: PageEntry[]): string {
  const idx = entries.filter((e) => e.indexable);
  const lines = intro();
  const airports = idx.filter((e) => e.kind === "airport" || e.kind === "airports");
  const routes = idx.filter((e) => e.kind === "route");
  const rules = idx.filter((e) => ["how", "faq", "about"].includes(e.kind));
  const guides = idx.filter((e) => e.kind === "guide");
  const legal = idx.filter((e) => e.kind === "legal" || e.kind === "credits");
  if (airports.length) lines.push("## Flughäfen", "", ...airports.map((e) => link(e)), "");
  if (routes.length) {
    lines.push("## Strecken (Richtpreis Taxi gesamt · pro Person zu viert inkl. Gebühr · km · Minuten)", "", ...routes.map((e) => link(e)), "");
  }
  if (rules.length) lines.push("## So funktioniert's und Regeln", "", ...rules.map((e) => link(e)), "");
  if (guides.length) lines.push("## Ratgeber", "", ...guides.map((e) => link(e)), "");
  if (legal.length) lines.push("## Rechtliches", "", ...legal.map((e) => link(e)), "");
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

export function renderLlmsFullTxt(entries: PageEntry[]): string {
  const parts = [intro().join("\n").trim()];
  for (const e of entries.filter((x) => x.indexable && x.kind !== "legal" && x.kind !== "credits")) {
    parts.push(e.markdown().trim());
  }
  return `${parts.join("\n\n---\n\n")}\n`;
}
