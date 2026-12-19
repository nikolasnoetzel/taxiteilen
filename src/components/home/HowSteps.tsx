import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { fill } from "@/content/template";

const g = (s: string) => fill(s, { where: "home how it works" });

const STEPS = [
  {
    title: "Fahrt finden oder anlegen",
    text: "Wähle Flughafen, Strecke, Datum und Uhrzeit. Gibt es schon eine passende Fahrt, buchst du einen Platz. Sonst legst du selbst eine an und bist der Initiator: Du bestellst das Taxi und zahlst es im Wagen. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
  },
  {
    title: "Anteil vorab zahlen",
    text: "Der Richtpreis der Strecke wird durch die angebotenen Plätze geteilt. Als Mitfahrer zahlst du diesen Anteil plus {fee_percent} Servicegebühr und {buffer_percent} Puffer, per Karte, Apple Pay oder Google Pay. Nach der Fahrt teilen alle den echten Preis laut Beleg zu gleichen Teilen, was vom Puffer nicht gebraucht wird, kommt zurück. Wird das Taxi teurer, zahlen alle ihren Teil am Mehrbetrag nach.",
  },
  {
    title: "Treffen und einsteigen",
    text: "Der Initiator bestellt das Taxi bei einer der Taxizentralen, die wir für die Strecke empfehlen, und legt den Treffpunkt fest. Im Gruppenchat stimmt ihr euch ab. Trag deine Flugnummer ein, damit die anderen wissen, wann du landest.",
  },
];

/** "So funktioniert's" in three steps (copy/home.md, steps 3 and 4 merged). */
export function HowSteps() {
  return (
    <section id="so-funktionierts" aria-labelledby="so-titel" className="scroll-mt-20">
      <div className="container py-16 md:py-24">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <h2 id="so-titel" className="[text-wrap:balance] text-[2rem] font-bold leading-tight md:text-5xl">
            So funktioniert's
          </h2>
          <Link
            to="/so-funktionierts"
            className="inline-flex min-h-[44px] items-center gap-1.5 self-start font-semibold underline-offset-4 hover:underline md:self-auto"
          >
            Alle Regeln im Detail <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>

        <ol className="mt-8 grid grid-cols-1 gap-3 md:mt-12 md:grid-cols-3 md:gap-5">
          {STEPS.map((s, i) => (
            <li key={s.title} className="rounded-3xl border border-border/70 bg-card p-6 shadow-lift md:p-7">
              <span
                aria-hidden
                className="flex h-10 w-10 items-center justify-center rounded-full bg-accent font-display text-base font-bold text-accent-foreground"
              >
                {i + 1}
              </span>
              <h3 className="mt-5 text-xl font-bold leading-snug">{s.title}</h3>
              <p className="mt-2 leading-relaxed text-muted-foreground">{g(s.text)}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
