import { Link } from "react-router-dom";
import { getCatalogEntry, filledFaq } from "@/content/catalog";
import content from "@/content/pages/so-funktionierts";
import { getSnapRoute } from "@/content/snapshot";
import { fill } from "@/content/template";
import { FaqList, PageHeader, Paragraphs, ProseList, SeatPriceTable, Section, SeoPage } from "./parts";

const t = (s: string) => fill(s, { where: "/so-funktionierts" });

/** /so-funktionierts */
const HowItWorks = () => {
  const entry = getCatalogEntry("/so-funktionierts")!;
  const example = getSnapRoute(content.exampleRouteKey);
  return (
    <SeoPage crumbs={entry.breadcrumbs}>
      <PageHeader h1={entry.h1}>
        <Paragraphs items={content.intro} t={t} />
      </PageHeader>

      <Section id="schritte" heading="In vier Schritten">
        <ol className="space-y-6">
          {content.steps.map((s, i) => (
            <li key={s.title} className="space-y-1">
              <h3 className="font-display text-lg font-semibold">
                {i + 1}. {s.title}
              </h3>
              <p className="leading-relaxed">{t(s.text)}</p>
            </li>
          ))}
        </ol>
      </Section>

      {content.sections.map((s) => (
        <Section key={s.id ?? s.heading} id={s.id} heading={s.heading}>
          <Paragraphs items={s.paragraphs} t={t} />
          {s.id === "preis" && example && (
            <SeatPriceTable fixedPriceCents={example.fixedPriceCents} caption={`Beispiel ${example.hub.name} ↔ ${example.city.name}`} />
          )}
          <ProseList items={s.list} t={t} />
        </Section>
      ))}

      {content.faq?.length ? (
        <Section id="fragen" heading="Häufige Fragen">
          <FaqList items={filledFaq(content.faq, t)} name="faq-how" />
        </Section>
      ) : null}

      <Section id="weiter" heading="Weiter">
        <ul className="space-y-1">
          <li>
            <Link to="/flughafen" className="inline-flex min-h-[44px] items-center underline underline-offset-4">
              Alle Flughäfen und Strecken mit Preisen
            </Link>
          </li>
          <li>
            <Link to="/faq" className="inline-flex min-h-[44px] items-center underline underline-offset-4">
              Häufige Fragen zu Preis, Bezahlung und Stornierung
            </Link>
          </li>
        </ul>
      </Section>
    </SeoPage>
  );
};

export default HowItWorks;
