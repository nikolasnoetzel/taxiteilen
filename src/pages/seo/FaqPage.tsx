import { Link } from "react-router-dom";
import { getCatalogEntry, filledFaq } from "@/content/catalog";
import content from "@/content/pages/faq";
import { fill } from "@/content/template";
import { FaqList, PageHeader, Paragraphs, Section, SeoPage } from "./parts";

const t = (s: string) => fill(s, { where: "/faq" });

/** /faq */
const FaqPage = () => {
  const entry = getCatalogEntry("/faq")!;
  return (
    <SeoPage crumbs={entry.breadcrumbs}>
      <PageHeader h1={entry.h1}>
        <Paragraphs items={content.intro} t={t} />
      </PageHeader>
      {content.groups.map((g) => (
        <Section key={g.heading} id={g.id} heading={g.heading}>
          <FaqList items={filledFaq(g.items, t)} name={`faq-${g.id ?? g.heading}`} />
        </Section>
      ))}
      <Section id="weiter" heading="Weiter">
        <ul className="space-y-1">
          <li>
            <Link to="/so-funktionierts" className="inline-flex min-h-[44px] items-center underline underline-offset-4">
              So funktioniert TaxiTeilen
            </Link>
          </li>
          <li>
            <Link to="/flughafen" className="inline-flex min-h-[44px] items-center underline underline-offset-4">
              Alle Flughäfen und Strecken mit Preisen
            </Link>
          </li>
        </ul>
      </Section>
    </SeoPage>
  );
};

export default FaqPage;
