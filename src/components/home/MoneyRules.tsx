import { Check } from "lucide-react";
import { getSnapRoute } from "@/content/snapshot";
import { formatEur, seatPrice } from "@/content/prices";
import { fill } from "@/content/template";

/** Example route for the price breakdown (not an owner-pending price). */
const EXAMPLE_KEY = "FRA:mainz";
const SEATS = 4;

const g = (s: string) => fill(s, { where: "home money rules" });

/** Plain list, no bold labels (copy/README.md). Rules from docs/policies.md P1, P2, P4, P5, P8. */
const RULES = [
  "Bis 24 Stunden vor der Abfahrt stornierst du kostenlos und bekommst Anteil und Gebühr zurück.",
  "Stornierst du später, behalten wir den Betrag ein: Dein Anteil geht an den Initiator, der mit dir geplant hat, die Gebühr bleibt bei uns.",
  "Sagt der Initiator ab und übernimmt niemand die Fahrt, bekommst du alles zurück.",
  "Frühestens 48 Stunden nach der Abfahrt zahlen wir die Anteile an den Initiator aus.",
  "Hat die Fahrt nicht stattgefunden, meldest du das bis dahin in der App. Dann halten wir die Auszahlung für die ganze Gruppe an, bis wir den Fall entschieden haben.",
  "Bezahlt wird über Stripe, per Karte, Apple Pay oder Google Pay. Lastschrift geht nicht.",
];

/** "Was mit deinem Geld passiert": the money rules in plain words plus one worked example. */
export function MoneyRules() {
  return (
    <section id="geld" aria-labelledby="geld-titel" className="scroll-mt-20 border-t border-border bg-secondary/50">
      <div className="container py-16 md:py-24">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-14">
          <div className="lg:col-span-7">
            <h2 id="geld-titel" className="[text-wrap:balance] text-[2rem] font-bold leading-tight md:text-5xl">
              Was mit deinem Geld passiert
            </h2>
            <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-muted-foreground md:text-lg">
              Du zahlst deinen Anteil beim Buchen. Bis zur Auszahlung liegt das Geld bei uns, nicht beim Initiator.
            </p>
            <ul className="mt-8 space-y-4">
              {RULES.map((r) => (
                <li key={r} className="flex gap-3.5 leading-relaxed">
                  <span
                    aria-hidden
                    className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foreground text-background"
                  >
                    <Check className="h-3.5 w-3.5" strokeWidth={3} />
                  </span>
                  <span>{r}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="lg:col-span-5">
            <PriceReceipt />
          </div>
        </div>
      </div>
    </section>
  );
}

function PriceReceipt() {
  const route = getSnapRoute(EXAMPLE_KEY);
  if (!route) return null;
  const p = seatPrice(route.fixedPriceCents, SEATS);
  const others = SEATS - 1;
  const rows: [string, string][] = [
    ["Festpreis fürs ganze Taxi", formatEur(route.fixedPriceCents)],
    [`Geteilt durch ${SEATS} Plätze`, formatEur(p.seatCents, "always")],
    [g("Servicegebühr {fee_percent}"), `+ ${formatEur(p.feeCents, "always")}`],
  ];
  return (
    <figure className="rounded-3xl border border-border/70 bg-card p-6 shadow-lift-lg md:p-8">
      <figcaption>
        <p className="text-sm font-semibold text-muted-foreground">Beispiel mit {SEATS} Plätzen</p>
        <p className="mt-1 font-display text-xl font-bold leading-snug">
          {route.hub.name} nach {route.city.name}
        </p>
      </figcaption>
      <dl className="mt-6 space-y-3 text-[15px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="font-semibold">{v}</dd>
          </div>
        ))}
        <div className="route-dash h-px" aria-hidden />
        <div className="flex items-baseline justify-between gap-4">
          <dt className="font-semibold">Du zahlst als Mitfahrer</dt>
          <dd className="font-display text-2xl font-bold">{formatEur(p.riderCents, "always")}</dd>
        </div>
      </dl>
      <p className="mt-6 rounded-2xl bg-secondary/70 p-4 text-sm leading-relaxed text-muted-foreground">
        Der Initiator zahlt {formatEur(route.fixedPriceCents)} im Taxi. Sind alle Plätze gebucht, bekommt er {others} ×{" "}
        {formatEur(p.seatCents, "always")} = {formatEur(p.seatCents * others, "always")} und trägt netto{" "}
        {formatEur(p.initiatorNetCents, "always")}.
      </p>
    </figure>
  );
}
