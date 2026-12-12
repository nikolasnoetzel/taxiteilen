import { getCatalogEntry, filledFaq, NIGHT_GUIDE_PATH } from "@/content/catalog";
import content from "@/content/pages/faq";
import { SNAP_AIRPORTS } from "@/content/snapshot";
import { fill, formatDate } from "@/content/template";
import { LinkList, OnThisPage } from "@/components/seo/LinkList";
import { FaqList, PageHeader, PageStand, Paragraphs, Section, SeoPage } from "./parts";

const t = (s: string) => fill(s, { where: "/faq" });

const groupId = (g: { id?: string; heading: string }) => g.id ?? g.heading.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** /faq: grouped questions, every answer in the prerendered HTML (<details>). */
const FaqPage = () => {
  const entry = getCatalogEntry("/faq")!;
  return (
    <SeoPage crumbs={entry.breadcrumbs}>
      <PageHeader h1={entry.h1}>
        <Paragraphs items={content.intro} t={t} lead />
      </PageHeader>

      <OnThisPage items={content.groups.map((g) => ({ id: groupId(g), label: g.heading }))} className="mb-8 md:mb-10" />

      {content.groups.map((g) => (
        <Section key={g.heading} id={groupId(g)} heading={g.heading}>
          <FaqList items={filledFaq(g.items, t)} name={`faq-${groupId(g)}`} />
        </Section>
      ))}

      <Section id="weiter" heading="Weiter">
        <LinkList
          items={[
            { to: "/so-funktionierts", label: "So funktioniert TaxiTeilen", meta: "Rollen, Preisformel, Fristen" },
            { to: "/flughafen", label: `Alle ${SNAP_AIRPORTS.length} Flughäfen und Strecken mit Preisen` },
            { to: NIGHT_GUIDE_PATH, label: "Nachts gelandet, keine Bahn mehr: letzte Abfahrten je Flughafen" },
          ]}
        />
      </Section>

      <PageStand>Stand {formatDate(content.updated)}.</PageStand>
    </SeoPage>
  );
};

export default FaqPage;
