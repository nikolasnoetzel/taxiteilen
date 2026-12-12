import type { HomeFaqContent } from "../types";

/**
 * FAQ on the home page. Numbers come from placeholders ({HAM:kiel.p4_rider} …),
 * never typed. Rendered by HomeFaqSection (src/components/home). Most items
 * repeat /faq, so the home page has no FAQPage JSON-LD; /faq carries it
 * (HOME_RENDERS_CONTENT_FAQ in src/content/catalog.ts).
 */
const homeFaq: HomeFaqContent = {
  updated: "2026-12-12",
  exampleRouteKey: "HAM:kiel",
  items: [
    {
      q: "Was ist TaxiTeilen?",
      a: "TaxiTeilen bringt Leute zusammen, die ungefähr zur selben Zeit vom selben Flughafen in dieselbe Stadt wollen, oder von dort zum Flughafen. Eine Person legt die Fahrt an und bestellt ein normales Taxi, die anderen zahlen ihren Anteil vorab über TaxiTeilen. Wir sind kein Taxiunternehmen; ihr fahrt mit einem Taxi einer örtlichen Taxizentrale.",
    },
    {
      q: "Was kostet mich die Fahrt?",
      a: "Jede Strecke hat einen Festpreis. Geteilt durch die angebotenen Plätze ergibt das den Platzpreis, und als Mitfahrer zahlst du den Platzpreis plus {fee_percent} Servicegebühr. Beispiel {HAM:kiel.hub_name} nach Kiel mit vier Plätzen: {HAM:kiel.fixed_price} Festpreis, {HAM:kiel.p4_seat} Platzpreis, du zahlst {HAM:kiel.p4_rider}.",
    },
    {
      q: "Woher kommt der Festpreis?",
      a: "Wo die Stadt einen amtlichen Festpreis festlegt, übernehmen wir ihn. Sonst nehmen wir einen Richtwert des Flughafens oder der Stadt oder den veröffentlichten Festpreis einer örtlichen Taxizentrale, oder wir rechnen die Strecke nach dem amtlichen Taxitarif und runden ab. Einige Preise, etwa nach Kiel, hat TaxiTeilen selbst festgelegt. Wo es eine amtliche oder veröffentlichte Grundlage gibt, steht sie mit Quelle auf der Seite der Strecke. Der Preis gilt zu jeder Uhrzeit.",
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
      q: "Kann ich stornieren?",
      a: "Bis 24 Stunden vor der Abfahrt kostenlos, du bekommst Anteil und Gebühr zurück. Danach behalten wir den Betrag ein: Dein Anteil geht an den Initiator, der mit dir geplant hat, die Gebühr bleibt bei uns.",
    },
    {
      q: "Was ist, wenn mein Flug Verspätung hat?",
      a: "Trag deine Flugnummer in der Fahrt ein, damit die anderen wissen, wann du landest. Wird es später, sag im Gruppenchat Bescheid. Kommst du gar nicht, gilt das wie eine späte Stornierung, und dein Anteil wird nicht erstattet. Plan deshalb beim Anlegen oder Buchen etwas Puffer zwischen Landung und Abfahrt ein.",
    },
    {
      q: "Welche Strecken gibt es?",
      a: "{airports_count} Flughäfen und {routes_count} Strecken in Deutschland, jede in beide Richtungen. Die Liste mit allen Preisen steht unter Flughäfen.",
    },
  ],
};

export default homeFaq;
