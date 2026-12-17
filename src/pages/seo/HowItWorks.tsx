import { Link } from "react-router-dom";
import { CarTaxiFront, UserRound } from "lucide-react";
import { getCatalogEntry, filledFaq, NIGHT_GUIDE_PATH } from "@/content/catalog";
import content from "@/content/pages/so-funktionierts";
import { getSnapRoute, SNAP_AIRPORTS } from "@/content/snapshot";
import { fill, formatDate } from "@/content/template";
import { Button } from "@/components/ui/button";
import { LinkList, OnThisPage } from "@/components/seo/LinkList";
import {
  FaqList,
  PageHeader,
  PageStand,
  Paragraphs,
  PriceFormula,
  ProseList,
  SeatPriceTable,
  Section,
  SeoPage,
} from "./parts";

const t = (s: string) => fill(s, { where: "/so-funktionierts" });

const COUNT_WORDS = ["null", "einem", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht"];

/** The two roles (docs/policies.md, "Rollen & Geldfluss"). */
const ROLES = [
  {
    icon: CarTaxiFront,
    title: "Initiator",
    text: "Legt die Fahrt an, bestellt das Taxi bei einer der Taxizentralen, die wir für die Strecke empfehlen, und zahlt den Fahrer direkt. Er lädt danach ein Foto vom Taxibeleg hoch, zahlt keine Servicegebühr und bekommt die Anteile der Mitfahrer frühestens 48 Stunden nach der Abfahrt. Seinen eigenen Platz und einen Platz, der frei bleibt, trägt er selbst. Für die Auszahlung richtet er einmal ein Konto bei unserem Zahlungsdienstleister Stripe ein.",
  },
  {
    icon: UserRound,
    title: "Mitfahrer",
    text: "Bucht einen Platz und zahlt den Anteil am Richtpreis plus {fee_percent} Servicegebühr und {buffer_percent} Puffer vorab, per Karte, Apple Pay oder Google Pay. Nach der Fahrt zahlt er seinen gleichen Teil vom echten Preis laut Beleg; was vom Puffer übrig bleibt, kommt zurück. Bis 24 Stunden vor der Abfahrt storniert er kostenlos.",
  },
];

/** Deadlines of one ride in order (docs/policies.md, "Feste Parameter"). */
const TIMELINE = [
  { when: "Beim Buchen", what: "Der Mitfahrer zahlt Anteil und Gebühr. Bis zur Auszahlung liegt das Geld bei uns." },
  { when: "Bis 24 Stunden vor der Abfahrt", what: "Mitfahrer stornieren kostenlos und bekommen alles zurück, was sie bezahlt haben." },
  { when: "Bis 60 Minuten vor der Abfahrt", what: "Fahrten anlegen und Plätze buchen geht bis hierhin." },
  { when: "Abfahrt", what: "Der Initiator zahlt das Taxi direkt beim Fahrer." },
  { when: "Bis 48 Stunden danach", what: "Wer meldet, dass die Fahrt nicht stattgefunden hat, hält die Auszahlung an, bis wir entschieden haben." },
  { when: "Frühestens 48 Stunden nach der Abfahrt", what: "Wir zahlen die Anteile an den Initiator aus, wenn keine solche Meldung offen ist." },
];

/** /so-funktionierts: roles, price formula with the 2/3/4-seat table, deadlines, cancellation and payout. */
const HowItWorks = () => {
  const entry = getCatalogEntry("/so-funktionierts")!;
  const example = getSnapRoute(content.exampleRouteKey);
  const faq = content.faq?.length ? filledFaq(content.faq, t) : [];
  const stepsHeading = `In ${COUNT_WORDS[content.steps.length] ?? content.steps.length} Schritten`;

  const toc = [
    { id: "schritte", label: "Ablauf" },
    { id: "rollen", label: "Rollen" },
    ...content.sections.filter((s) => s.id && s.heading).map((s) => ({ id: s.id!, label: s.heading! })),
    { id: "fristen", label: "Fristen" },
    ...(faq.length ? [{ id: "fragen", label: "Fragen" }] : []),
  ];

  return (
    <SeoPage crumbs={entry.breadcrumbs}>
      <PageHeader h1={entry.h1} eyebrow="Taxi teilen am Flughafen">
        <Paragraphs items={content.intro} t={t} lead />
        <div className="grid grid-cols-2 gap-2 pt-2 sm:flex sm:gap-3">
          <Button asChild size="lg" className="h-12 px-6">
            <Link to="/suche">Fahrt finden</Link>
          </Button>
          <Button asChild size="lg" variant="outline" className="h-12 px-6">
            <Link to="/fahrt-erstellen">Fahrt anbieten</Link>
          </Button>
        </div>
      </PageHeader>

      <OnThisPage items={toc} className="mb-8 md:mb-10" />

      <Section id="schritte" heading={stepsHeading}>
        <ol className="space-y-3">
          {content.steps.map((s, i) => (
            <li key={s.title} className="flex gap-4 rounded-2xl border border-border/70 bg-card p-4 shadow-lift sm:p-5">
              <span
                aria-hidden
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-bold text-accent-foreground"
              >
                {i + 1}
              </span>
              <div className="min-w-0">
                <h3 className="text-lg font-bold leading-snug">
                  <span className="sr-only">Schritt {i + 1}: </span>
                  {s.title}
                </h3>
                <p className="mt-1.5 leading-relaxed text-foreground/80">{t(s.text)}</p>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section id="rollen" heading="Wer was macht">
        <div className="grid gap-3 sm:grid-cols-2">
          {ROLES.map((role) => (
            <div key={role.title} className="rounded-2xl border border-border/70 bg-card p-5 shadow-lift">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                <role.icon className="h-5 w-5" aria-hidden />
              </span>
              <h3 className="mt-4 text-lg font-bold">{role.title}</h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-foreground/80">{t(role.text)}</p>
            </div>
          ))}
        </div>
      </Section>

      {content.sections.map((s) => (
        <Section key={s.id ?? s.heading} id={s.id} heading={s.heading}>
          <Paragraphs items={s.paragraphs} t={t} />
          {s.id === "preis" && example && (
            <>
              <PriceFormula pricing={example.pricing} dir="to_hub" seats={4} label={`${example.city.name} → ${example.hub.name}`} />
              <SeatPriceTable
                pricing={example.pricing}
                dir="to_hub"
                caption={`Beispiel ${example.city.name} → ${example.hub.name}: was du je nach Zahl der Plätze heute zahlst, voraussichtlich und höchstens`}
              />
              <p className="text-sm text-muted-foreground">
                <Link
                  to={example.path}
                  className="font-semibold text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
                >
                  Taxi vom {example.airport.searchName} nach {example.city.name} teilen
                </Link>
                <span className="mx-1.5" aria-hidden>
                  ·
                </span>
                <Link to="/flughafen" className="font-semibold text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground">
                  Preise aller Strecken
                </Link>
              </p>
            </>
          )}
          <ProseList items={s.list} t={t} />
        </Section>
      ))}

      <Section id="fristen" heading="Die Fristen einer Fahrt">
        <ol className="relative ml-1 space-y-6 border-l border-border pl-6">
          {TIMELINE.map((step) => (
            <li key={step.when} className="relative">
              <span aria-hidden className="absolute -left-[1.85rem] top-1 h-3 w-3 rounded-full border-2 border-background bg-foreground ring-2 ring-accent" />
              <p className="font-semibold leading-snug">{step.when}</p>
              <p className="mt-1 leading-relaxed text-foreground/80">{step.what}</p>
            </li>
          ))}
        </ol>
      </Section>

      {faq.length > 0 && (
        <Section id="fragen" heading="Häufige Fragen">
          <FaqList items={faq} name="faq-how" />
        </Section>
      )}

      <Section id="weiter" heading="Weiter">
        <LinkList
          items={[
            {
              to: "/flughafen",
              label: `Alle ${SNAP_AIRPORTS.length} Flughäfen und Strecken mit Preisen`,
            },
            { to: "/faq", label: "Häufige Fragen zu Preis, Bezahlung und Stornierung" },
            { to: NIGHT_GUIDE_PATH, label: "Nachts gelandet, keine Bahn mehr: letzte Abfahrten je Flughafen" },
          ]}
        />
      </Section>

      <PageStand>
        Stand {formatDate(content.updated)}. Preise aus den Streckendaten von TaxiTeilen, berechnet mit derselben Formel wie beim Buchen.
        Verbindlich sind die{" "}
        <Link to="/agb" className="underline decoration-foreground/30 underline-offset-2 hover:text-foreground">
          AGB
        </Link>
        .
      </PageStand>
    </SeoPage>
  );
};

export default HowItWorks;
