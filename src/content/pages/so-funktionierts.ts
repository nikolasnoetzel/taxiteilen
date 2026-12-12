import type { HowItWorksContent } from "../types";

/** /so-funktionierts. Rules from docs/policies.md (Policy v2, Stand 11.12.2026). */
const howItWorks: HowItWorksContent = {
  status: "ready",
  updated: "2026-12-12",
  seo: {
    title: "So funktioniert's: Taxikosten teilen am Flughafen | TaxiTeilen",
    description:
      "Wie du ein Flughafen-Taxi mit TaxiTeilen teilst: Festpreis durch Plätze, Mitfahrer zahlen ihren Anteil plus {fee_percent} vorab, kostenlos stornieren bis 24 Stunden vorher.",
    h1: "So funktioniert TaxiTeilen",
  },
  intro: [
    "Eine Person legt die Fahrt an und bestellt das Taxi, die anderen buchen einen Platz und zahlen ihren Anteil vorab. Wer anlegt, ist bei uns der Initiator. Alle anderen sind Mitfahrer.",
  ],
  steps: [
    {
      title: "Fahrt finden oder anlegen",
      text: "Wähle deinen Flughafen, die Strecke, das Datum und die Uhrzeit. Gibt es schon eine passende Fahrt, buchst du einen Platz. Sonst legst du selbst eine an. Anlegen und Buchen geht bis 60 Minuten vor der Abfahrt.",
    },
    {
      title: "Anteil vorab zahlen",
      text: "Der Festpreis der Strecke wird durch die angebotenen Plätze geteilt. Als Mitfahrer zahlst du diesen Platzpreis plus {fee_percent} Servicegebühr, per Karte, Apple Pay oder Google Pay. Dein Preis steht fest, sobald die Fahrt angelegt ist, auch wenn am Ende ein Platz frei bleibt.",
    },
    {
      title: "Treffen und einsteigen",
      text: "Der Initiator bestellt das Taxi bei einer der Taxizentralen, die wir für die Strecke empfehlen, und legt den Treffpunkt fest, zum Beispiel den Taxistand im Ankunftsbereich. Im Gruppenchat stimmt ihr euch ab. Wer seine Flugnummer einträgt, zeigt den anderen, wann er landet.",
    },
    {
      title: "Abrechnen",
      text: "Der Initiator zahlt den Fahrer direkt im Taxi. 48 Stunden nach der Abfahrt zahlen wir ihm die Anteile der Mitfahrer aus.",
    },
  ],
  exampleRouteKey: "HAM:kiel",
  sections: [
    {
      id: "preis",
      heading: "Was du zahlst",
      paragraphs: [
        "Beispiel {HAM:kiel.hub_name} nach Kiel: Für die Strecke rechnen wir mit {HAM:kiel.fixed_price} Festpreis. Die Tabelle zeigt, was jeder Mitfahrer bei zwei, drei oder vier Plätzen zahlt und was der Initiator trägt, wenn alle Plätze gebucht sind.",
        "Zu viert zahlst du als Mitfahrer {HAM:kiel.p4_share} des Festpreises. Bleibt ein Platz frei, trägt ihn der Initiator; dein Preis ändert sich nicht.",
      ],
    },
    {
      id: "geld",
      heading: "Was mit deinem Geld passiert",
      paragraphs: ["Du zahlst deinen Anteil beim Buchen. Bis zur Auszahlung liegt das Geld bei uns, nicht beim Initiator."],
      list: [
        "Bis 24 Stunden vor der Abfahrt stornierst du kostenlos und bekommst Anteil und Gebühr zurück.",
        "Sagt der Initiator ab und übernimmt niemand die Fahrt, bekommst du alles zurück.",
        "Frühestens 48 Stunden nach der Abfahrt zahlen wir die Anteile an den Initiator aus.",
        "Hat die Fahrt nicht stattgefunden, meldest du das bis dahin in der App. Dann halten wir die Auszahlung für die ganze Gruppe an, bis wir den Fall entschieden haben.",
        "Bezahlt wird über Stripe, per Karte, Apple Pay oder Google Pay. Lastschrift geht nicht.",
      ],
    },
    {
      id: "absagen",
      heading: "Wenn jemand absagt",
      paragraphs: [
        "Stornierst du weniger als 24 Stunden vor der Abfahrt, behalten wir den Betrag ein. Dein Anteil geht an den Initiator, die Gebühr bleibt bei uns.",
        "Sagt der Initiator mindestens 24 Stunden vorher ab, kann ein Mitfahrer die Fahrt innerhalb von 12 Stunden übernehmen, spätestens bis 24 Stunden vor der Abfahrt. Übernimmt niemand, lösen wir die Fahrt auf und alle bekommen ihr Geld vollständig zurück.",
        "Sagt der Initiator weniger als 24 Stunden vorher ab, bekommen alle Mitfahrer ihr Geld vollständig zurück, und der Initiator erhält einen Strike. Nach drei Strikes sperren wir das Konto.",
      ],
    },
  ],
};

export default howItWorks;
