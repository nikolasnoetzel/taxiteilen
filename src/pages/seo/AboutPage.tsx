import { Link } from "react-router-dom";
import { getCatalogEntry } from "@/content/catalog";
import content from "@/content/pages/ueber-uns";
import { fill } from "@/content/template";
import { PageHeader, Paragraphs, ProseList, Section, SeoPage } from "./parts";

const t = (s: string) => fill(s, { where: "/ueber-uns" });

/** /ueber-uns */
const AboutPage = () => {
  const entry = getCatalogEntry("/ueber-uns")!;
  return (
    <SeoPage crumbs={entry.breadcrumbs}>
      <PageHeader h1={entry.h1}>
        <Paragraphs items={content.intro} t={t} />
      </PageHeader>
      {content.sections.map((s) => (
        <Section key={s.id ?? s.heading} id={s.id} heading={s.heading}>
          <Paragraphs items={s.paragraphs} t={t} />
          <ProseList items={s.list} t={t} />
        </Section>
      ))}
      <p className="border-t border-border pt-6">
        <Link to="/impressum" className="inline-flex min-h-[44px] items-center underline underline-offset-4">
          Impressum
        </Link>
      </p>
    </SeoPage>
  );
};

export default AboutPage;
