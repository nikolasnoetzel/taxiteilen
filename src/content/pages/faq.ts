import type { FaqPageContent } from "../types";

/** /faq. Answers with numbers use placeholders; rules from docs/policies.md. */
const faq: FaqPageContent = {
  status: "ready",
  updated: "2026-12-12",
  seo: {
    title: "Fragen und Antworten zum Taxi teilen | TaxiTeilen",
    description:
      "Was eine geteilte Taxifahrt kostet, wie du bezahlst, bis wann du stornieren kannst und was passiert, wenn der Initiator absagt.",
    h1: "Häufige Fragen",
  },
  intro: [
    "Hier stehen die Regeln für Preis, Bezahlung und Stornierung, so wie sie bei jeder Fahrt gelten. Den Ablauf Schritt für Schritt findest du unter „So funktioniert's“.",
  ],
  groups: [
    {
      heading: "TaxiTeilen",
      id: "allgemein",
      items: [
        {
          q: "Was ist TaxiTeilen?",
          a: "TaxiTeilen bringt Leute zusammen, die ungefähr zur selben Zeit vom selben Flughafen in dieselbe Stadt wollen, oder von dort zum Flughafen. Eine Person legt die Fahrt an und bestellt ein normales Taxi, die anderen zahlen ihren Anteil vorab über TaxiTeilen. Wir sind kein Taxiunternehmen; ihr fahrt mit einem Taxi einer örtlichen Taxizentrale.",
        },
        {
          q: "Welche Strecken gibt es?",
          a: "{airports_count} Flughäfen und {routes_count} Strecken in Deutschland, jede in beide Richtungen. Die Liste mit allen Preisen steht unter Flughäfen.",
        },
        {
          q: "Bis wann kann ich eine Fahrt anlegen oder buchen?",
          a: "Bis 60 Minuten vor der Abfahrt. Wenn du spät landest, legst du die Fahrt am besten an, bevor du abfliegst.",
        },
      ],
    },
    {
      heading: "Preis und Bezahlung",
      id: "preis",
      items: [
        {
          q: "Was kostet mich die Fahrt?",
          a: "Jede Strecke hat einen Festpreis. Geteilt durch die angebotenen Plätze ergibt das den Platzpreis, und als Mitfahrer zahlst du den Platzpreis plus {fee_percent} Servicegebühr. Beispiel {HAM:kiel.hub_name} nach Kiel mit vier Plätzen: {HAM:kiel.fixed_price} Festpreis, {HAM:kiel.p4_seat} Platzpreis, du zahlst {HAM:kiel.p4_rider}.",
        },
        {
          q: "Woher kommt der Festpreis einer Strecke?",
          a: "Wo die Stadt einen amtlichen Festpreis festlegt, übernehmen wir ihn. Sonst nehmen wir einen Richtwert des Flughafens oder der Stadt oder den veröffentlichten Festpreis einer örtlichen Taxizentrale, oder wir rechnen die Strecke nach dem amtlichen Taxitarif und runden ab. Einige Preise, etwa nach Kiel, hat TaxiTeilen selbst festgelegt. Wo es eine amtliche oder veröffentlichte Grundlage gibt, steht sie mit Quelle auf der Seite der Strecke. Der Festpreis gilt zu jeder Uhrzeit, also auch nachts.",
        },
        {
          q: "Was ist, wenn das Taxi am Ende mehr oder weniger kostet?",
          a: "Den Fahrer zahlt der Initiator. Die Anteile der Mitfahrer richten sich immer nach dem Festpreis und ändern sich nicht. Wo ein Festpreis vereinbart werden kann, vereinbart der Initiator ihn bei der Bestellung. Sonst läuft der Taxameter; zeigt er mehr als den Festpreis, trägt der Initiator die Differenz.",
        },
        {
          q: "Wie viele Plätze hat eine Fahrt?",
          a: "Zwei bis acht, je nachdem, was der Initiator anbietet. Reist er selbst zu zweit, belegt er zwei Plätze. Ab fünf Fahrgästen braucht ihr ein Großraumtaxi; das klärt der Initiator bei der Bestellung.",
        },
        {
          q: "Was passiert, wenn nicht alle Plätze voll werden?",
          a: "Dein Preis bleibt gleich. Er hängt an den Plätzen, die der Initiator anbietet, und steht fest, sobald die Fahrt angelegt ist. Einen freien Platz trägt der Initiator. Hat 24 Stunden vor der Abfahrt noch niemand gebucht, kann er die Fahrt kostenlos absagen oder offen lassen.",
        },
        {
          q: "Was zahlt der Initiator?",
          a: "Er zahlt das Taxi direkt beim Fahrer und bekommt frühestens 48 Stunden nach der Abfahrt die Anteile der Mitfahrer. Eine Servicegebühr zahlt er nicht. Bei vier Plätzen nach Kiel trägt er netto {HAM:kiel.p4_initiator_net}. Um eine Fahrt anzulegen, richtest du einmal ein Auszahlungskonto bei unserem Zahlungsdienstleister Stripe ein.",
        },
        {
          q: "Wie bezahle ich?",
          a: "Per Karte, Apple Pay oder Google Pay über Stripe. Lastschrift (SEPA) ist nicht möglich.",
        },
        {
          q: "Wann bekommt der Initiator das Geld?",
          a: "Frühestens 48 Stunden nach der Abfahrt. Meldet jemand bis dahin, dass die Fahrt nicht stattgefunden hat, halten wir die Auszahlung für die ganze Gruppe an, bis wir den Fall entschieden haben.",
        },
      ],
    },
    {
      heading: "Stornieren und Absagen",
      id: "stornieren",
      items: [
        {
          q: "Kann ich stornieren?",
          a: "Bis 24 Stunden vor der Abfahrt kostenlos, du bekommst Anteil und Gebühr zurück. Danach behalten wir den Betrag ein: Dein Anteil geht an den Initiator, der mit dir geplant hat, die Gebühr bleibt bei uns.",
        },
        {
          q: "Was passiert, wenn ich zur Abfahrt nicht komme?",
          a: "Das gilt wie eine späte Stornierung: Dein Anteil geht an den Initiator, die Gebühr bleibt bei uns. Der Initiator kann das bis 48 Stunden nach der Abfahrt melden. Du bekommst dann eine E-Mail und kannst widersprechen, wenn es nicht stimmt.",
        },
        {
          q: "Was passiert, wenn der Initiator absagt?",
          a: "Sagt er mindestens 24 Stunden vorher ab, kann ein Mitfahrer die Fahrt innerhalb von 12 Stunden übernehmen, spätestens bis 24 Stunden vor der Abfahrt; dafür braucht er ein eingerichtetes Auszahlungskonto. Übernimmt niemand, lösen wir die Fahrt auf und alle bekommen ihr Geld vollständig zurück. Sagt er weniger als 24 Stunden vorher ab, bekommen alle Mitfahrer ihr Geld vollständig zurück, und der Initiator erhält einen Strike. Nach drei Strikes sperren wir das Konto.",
        },
      ],
    },
    {
      heading: "Am Flughafen",
      id: "unterwegs",
      items: [
        {
          q: "Wer bestellt das Taxi, und wo treffen wir uns?",
          a: "Der Initiator ruft eine der Taxizentralen an, die wir für die Strecke empfehlen; die Nummern stehen auf der Fahrtseite. Er kann einen Treffpunkt festlegen, etwa den Taxistand im Ankunftsbereich. Alles Weitere klärt ihr im Gruppenchat.",
        },
        {
          q: "Was ist, wenn mein Flug Verspätung hat?",
          a: "Trag deine Flugnummer in der Fahrt ein, damit die anderen wissen, wann du landest. Wird es später, sag im Gruppenchat Bescheid. Kommst du gar nicht, gilt das wie eine späte Stornierung, und dein Anteil wird nicht erstattet. Plan deshalb beim Anlegen oder Buchen etwas Puffer zwischen Landung und Abfahrt ein.",
        },
      ],
    },
  ],
};

export default faq;
