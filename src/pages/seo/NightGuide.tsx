import { Fragment } from "react";
import { Link } from "react-router-dom";
import { getCatalogEntry, isLivePath, NIGHT_GUIDE_PATH } from "@/content/catalog";
import content from "@/content/pages/nachtguide";
import { nightGuideRows, type NightGuideRow } from "@/content/night-guide";
import type { Source } from "@/content/types";
import { fill, formatDate, RECHECK_TEXT } from "@/content/template";
import { LinkList } from "@/components/seo/LinkList";
import { ResponsiveTable } from "@/components/seo/ResponsiveTable";
import {
  PageHeader,
  PageStand,
  Paragraphs,
  ProseList,
  Section,
  SeoPage,
  sourceHost,
  SourcesList,
  TIMETABLE_DISCLAIMER,
} from "./parts";

const t = (s: string) => fill(s, { where: NIGHT_GUIDE_PATH });

const link = "underline decoration-foreground/30 underline-offset-2 hover:text-foreground hover:decoration-foreground";

/**
 * Sources of one row by host ("efa.mvv-muenchen.de, bahnhof.de"), each host
 * once, linking to its first source. The full titles are in #quellen.
 */
function RowSources({ sources }: { sources: Source[] }) {
  const byHost = new Map<string, Source[]>();
  for (const s of sources) {
    const host = sourceHost(s.url);
    byHost.set(host, [...(byHost.get(host) ?? []), s]);
  }
  return (
    <>
      {[...byHost].map(([host, list], i) => (
        <Fragment key={host}>
          {i > 0 && ", "}
          <a href={list[0].url} rel="noopener" title={list.map((s) => s.title).join(" · ")} className={link}>
            {host}
          </a>
        </Fragment>
      ))}
    </>
  );
}

function gapText(r: NightGuideRow): string {
  if (r.gap) return r.gap;
  return r.hasHardNightGap === false ? "keine" : "–";
}

/** Every source the table cites, once, with the airport it belongs to. */
function rowSourceList(rows: NightGuideRow[]): { airport: string; source: Source }[] {
  const seen = new Set<string>();
  const out: { airport: string; source: Source }[] = [];
  for (const r of rows) {
    for (const s of r.sources) {
      if (seen.has(s.url)) continue;
      seen.add(s.url);
      out.push({ airport: r.airportName, source: s });
    }
  }
  return out;
}

/** /ratgeber/nachts-gelandet-kein-anschluss: last and first connection at every airport, each row with Stand and source. */
const NightGuide = () => {
  const entry = getCatalogEntry(NIGHT_GUIDE_PATH)!;
  const rows = nightGuideRows();
  const cited = rowSourceList(rows);
  const recheck = <span className="text-muted-foreground">{RECHECK_TEXT}</span>;

  return (
    <SeoPage crumbs={entry.breadcrumbs} wide>
      <PageHeader h1={entry.h1} eyebrow="Ratgeber">
        <Paragraphs items={content.intro} t={t} lead />
      </PageHeader>

      {content.before.map((s) => (
        <Section key={s.id ?? s.heading} id={s.id} heading={s.heading}>
          <Paragraphs items={s.paragraphs} t={t} />
          <ProseList items={s.list} t={t} />
        </Section>
      ))}

      <Section id="tabelle" heading="Letzte und erste Verbindung je Flughafen">
        <ResponsiveTable
          caption="Vom Flughafen in die Stadt. Jede Zeile führt zum Nachtabschnitt der Flughafenseite, mit allen Zielen und Quellen."
          headLabel="Flughafen"
          headClassName="md:w-[24%]"
          columns={[
            { label: "Letzte Verbindung" },
            { label: "Erste Verbindung" },
            { label: "Lücke", className: "md:w-[13%]" },
            { label: "Stand und Quelle", className: "md:w-[18%]" },
          ]}
          rows={rows.map((r) => ({
            key: r.href,
            head: (
              <>
                {isLivePath(r.href.split("#")[0]) ? (
                  <Link to={r.href} className="inline-flex min-h-[44px] items-center text-[16px] underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground md:min-h-0">
                    {r.airportName}
                    <span className="sr-only">: Nachtverbindungen</span>
                  </Link>
                ) : (
                  <span className="inline-flex min-h-[44px] items-center text-[16px] md:min-h-0">{r.airportName}</span>
                )}
                <span className="block text-[13px] font-normal text-muted-foreground">nach {r.destination}</span>
              </>
            ),
            span: r.needsRecheck ? (
              <span className="text-muted-foreground">
                Letzte und erste Verbindung: {RECHECK_TEXT}.
                {r.sources.length > 0 && (
                  <span className="block text-[13px]">
                    Fahrplanquelle: <RowSources sources={r.sources} />
                  </span>
                )}
              </span>
            ) : undefined,
            cells: r.needsRecheck
              ? []
              : [
                  r.last,
                  r.first,
                  gapText(r),
                  r.stand ? (
                    <span className="text-[13px] leading-relaxed text-muted-foreground">
                      Stand {formatDate(r.stand)}
                      {r.sources.length > 0 && (
                        <>
                          <br />
                          <RowSources sources={r.sources} />
                        </>
                      )}
                    </span>
                  ) : (
                    recheck
                  ),
                ],
          }))}
        />
        <p className="rounded-2xl bg-secondary/70 p-4 text-sm font-semibold leading-relaxed sm:p-5">{TIMETABLE_DISCLAIMER}</p>
      </Section>

      {content.after.map((s) => (
        <Section key={s.id ?? s.heading} id={s.id} heading={s.heading}>
          <Paragraphs items={s.paragraphs} t={t} />
          <ProseList items={s.list} t={t} />
        </Section>
      ))}

      <Section id="weiter" heading="Weiter">
        <LinkList
          className="max-w-3xl"
          items={[
            { to: "/so-funktionierts", label: "So funktioniert TaxiTeilen", meta: "Fahrt vor dem Abflug anlegen, Anteil vorab zahlen" },
            { to: "/flughafen", label: "Alle Flughäfen und Strecken mit Preisen" },
          ]}
        />
      </Section>

      {(content.sources.length > 0 || cited.length > 0) && (
        <Section id="quellen" heading="Quellen">
          <SourcesList sources={content.sources} />
          {cited.length > 0 && (
            <ul className="space-y-4">
              {cited.map(({ airport, source }) => (
                <li key={source.url} className="text-sm leading-relaxed">
                  <span className="block text-[13px] font-medium text-muted-foreground">{airport}</span>
                  <a href={source.url} rel="noopener" className={`font-medium [overflow-wrap:anywhere] ${link}`}>
                    {source.title}
                  </a>
                  <span className="block text-muted-foreground">
                    {sourceHost(source.url)}, abgerufen am {formatDate(source.accessed)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      <PageStand>Stand {formatDate(content.updated)}.</PageStand>
    </SeoPage>
  );
};

export default NightGuide;
