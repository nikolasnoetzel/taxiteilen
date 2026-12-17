import { getCatalogEntry } from "@/content/catalog";
import content from "@/content/pages/ueber-uns";
import { SNAP_AIRPORTS, SNAP_ROUTES } from "@/content/snapshot";
import { fill, formatDate } from "@/content/template";
import { LinkList } from "@/components/seo/LinkList";
import { PageHeader, PageStand, Paragraphs, ProseList, Section, SeoPage } from "./parts";

const t = (s: string) => fill(s, { where: "/ueber-uns" });

/**
 * Operator data exactly as in src/pages/Impressum.tsx. Phone and e-mail are
 * left out on purpose: the Impressum still shows placeholders there
 * (tech-plan §1.4), and placeholders are never repeated or marked up.
 */
const OPERATOR: [string, string][] = [
  ["Betreiber", "Snohomish Capital UG (haftungsbeschränkt)"],
  ["Geschäftsführer", "Nikolas Noetzel"],
  ["Handelsregister", "HRB 242039, Amtsgericht München"],
];

/** /ueber-uns: who runs TaxiTeilen, how the fixed prices are set, that we are not a taxi company. */
const AboutPage = () => {
  const entry = getCatalogEntry("/ueber-uns")!;
  return (
    <SeoPage crumbs={entry.breadcrumbs}>
      <PageHeader h1={entry.h1}>
        <Paragraphs items={content.intro} t={t} lead />
      </PageHeader>

      {content.sections.map((s) => (
        <Section key={s.id ?? s.heading} id={s.id} heading={s.heading}>
          <Paragraphs items={s.paragraphs} t={t} />
          <ProseList items={s.list} t={t} />
          {s.id === "betreiber" && (
            <dl className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-lift">
              {OPERATOR.map(([k, v]) => (
                <div
                  key={k}
                  className="border-t border-border/70 px-4 py-3.5 first:border-t-0 sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-6 sm:px-5"
                >
                  <dt className="text-sm text-muted-foreground">{k}</dt>
                  <dd className="mt-0.5 font-semibold sm:mt-0">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {s.id === "preise" && (
            <LinkList
              items={[
                {
                  to: "/flughafen",
                  label: `Alle Richtpreise: ${SNAP_AIRPORTS.length} Flughäfen, ${SNAP_ROUTES.length} Strecken`,
                },
              ]}
            />
          )}
        </Section>
      ))}

      <Section id="weiter" heading="Weiter">
        <LinkList
          items={[
            { to: "/so-funktionierts", label: "So funktioniert TaxiTeilen", meta: "Rollen, Preisformel, Stornieren und Auszahlung" },
            { to: "/impressum", label: "Impressum" },
            { to: "/agb", label: "Allgemeine Geschäftsbedingungen" },
          ]}
        />
      </Section>

      <PageStand>Stand {formatDate(content.updated)}.</PageStand>
    </SeoPage>
  );
};

export default AboutPage;
