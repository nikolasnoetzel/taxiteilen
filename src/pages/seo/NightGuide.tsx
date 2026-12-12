import { Link } from "react-router-dom";
import { getCatalogEntry, NIGHT_GUIDE_PATH } from "@/content/catalog";
import content from "@/content/pages/nachtguide";
import { nightGuideRows } from "@/content/night-guide";
import { fill, formatDate, RECHECK_TEXT } from "@/content/template";
import { PageHeader, Paragraphs, ProseList, Section, SeoPage, SourcesList, TIMETABLE_DISCLAIMER } from "./parts";

const t = (s: string) => fill(s, { where: NIGHT_GUIDE_PATH });

/** /ratgeber/nachts-gelandet-kein-anschluss */
const NightGuide = () => {
  const entry = getCatalogEntry(NIGHT_GUIDE_PATH)!;
  const rows = nightGuideRows();
  return (
    <SeoPage crumbs={entry.breadcrumbs} wide>
      <PageHeader h1={entry.h1}>
        <Paragraphs items={content.intro} t={t} />
      </PageHeader>

      {content.before.map((s) => (
        <Section key={s.id ?? s.heading} id={s.id} heading={s.heading}>
          <Paragraphs items={s.paragraphs} t={t} />
          <ProseList items={s.list} t={t} />
        </Section>
      ))}

      <Section id="tabelle" heading="Letzte und erste Verbindung je Flughafen">
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="py-2 pr-3 font-semibold">Flughafen</th>
                <th scope="col" className="py-2 pr-3 font-semibold">Ziel</th>
                <th scope="col" className="py-2 pr-3 font-semibold">Letzte Verbindung</th>
                <th scope="col" className="py-2 pr-3 font-semibold">Erste Verbindung</th>
                <th scope="col" className="py-2 font-semibold">Stand und Quelle</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.href} className="border-b border-border align-top">
                  <th scope="row" className="py-3 pr-3 font-semibold">
                    <Link to={r.href} className="underline underline-offset-4">
                      {r.airportName}
                    </Link>
                  </th>
                  <td className="py-3 pr-3">{r.destination}</td>
                  <td className="py-3 pr-3">{r.needsRecheck ? RECHECK_TEXT : r.last}</td>
                  <td className="py-3 pr-3">{r.needsRecheck ? RECHECK_TEXT : r.first}</td>
                  <td className="py-3">
                    {r.needsRecheck || !r.stand ? (
                      RECHECK_TEXT
                    ) : (
                      <>
                        {formatDate(r.stand)}
                        {r.sources.map((s) => (
                          <span key={s.id}>
                            {" "}
                            <a href={s.url} title={s.title} rel="noopener" className="underline underline-offset-2">
                              [{s.id.replace(/^S/, "")}]
                            </a>
                          </span>
                        ))}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm font-semibold">{TIMETABLE_DISCLAIMER}</p>
      </Section>

      {content.after.map((s) => (
        <Section key={s.id ?? s.heading} id={s.id} heading={s.heading}>
          <Paragraphs items={s.paragraphs} t={t} />
          <ProseList items={s.list} t={t} />
        </Section>
      ))}

      <Section id="weiter" heading="Weiter">
        <p>
          <Link to="/so-funktionierts" className="inline-flex min-h-[44px] items-center underline underline-offset-4">
            So funktioniert TaxiTeilen
          </Link>
        </p>
      </Section>

      {content.sources.length > 0 && (
        <Section id="quellen" heading="Quellen">
          <SourcesList sources={content.sources} />
        </Section>
      )}

      <p className="border-t border-border pt-6 text-sm text-muted-foreground">Stand: {formatDate(content.updated)}.</p>
    </SeoPage>
  );
};

export default NightGuide;
