import type { HomeFaqContent } from "../types";

/**
 * FAQ on the home page. Numbers come from placeholders ({HAM:kiel.p4_today} …),
 * never typed. Rendered by HomeFaqSection (src/components/home). Most items
 * repeat /faq, so the home page has no FAQPage JSON-LD; /faq carries it
 * (HOME_RENDERS_CONTENT_FAQ in src/content/catalog.ts).
 */
const homeFaq: HomeFaqContent = {
  updated: "2026-12-19",
  exampleRouteKey: "HAM:kiel",
  items: [
    {
      q: "Was ist TaxiTeilen?",
      a: "TaxiTeilen bringt Leute zusammen, die ungefähr zur selben Zeit vom selben Flughafen in dieselbe Stadt wollen, oder von dort zum Flughafen. Eine Person legt die Fahrt an und bestellt ein normales Taxi, die anderen zahlen ihren Anteil vorab über TaxiTeilen. Wir sind kein Taxiunternehmen; ihr fahrt mit einem Taxi einer örtlichen Taxizentrale.",
    },
    {
      q: "Was kostet mich die Fahrt?",
      a: "Jede Strecke hat einen Richtpreis. Beim Buchen zahlst du deinen Anteil am Richtpreis plus {fee_percent} Servicegebühr und {buffer_percent} Puffer. Nach der Fahrt teilen alle den echten Taxipreis laut Beleg zu gleichen Teilen, auch der Initiator, und den Puffer, den ihr nicht braucht, bekommst du zurück. Beispiel Kiel nach {HAM:kiel.hub_name} mit vier Plätzen und {HAM:kiel.richtpreis_to_hub} Richtpreis: Heute zahlst du {HAM:kiel.p4_today}, voraussichtlich sind es {HAM:kiel.p4_expected}, höchstens {HAM:kiel.p4_max}.",
    },
    {
      q: "Woher kommt der Richtpreis?",
      a: "Wo die Stadt einen amtlichen Festpreis festlegt, nehmen wir ihn als Richtpreis. Sonst nehmen wir einen Richtwert des Flughafens oder der Stadt oder den veröffentlichten Festpreis einer örtlichen Taxizentrale, oder wir rechnen die Strecke nach dem amtlichen Taxitarif. Einige Richtpreise, etwa nach Kiel, hat TaxiTeilen selbst geschätzt. Wo es eine amtliche oder veröffentlichte Grundlage gibt, steht sie mit Quelle auf der Seite der Strecke. Abgerechnet wird immer der echte Preis laut Beleg.",
    },
    {
      q: "Was passiert, wenn nicht alle Plätze voll werden?",
      a: "Dein Anteil wird nicht teurer, wenn Plätze frei bleiben. Er hängt an den Plätzen, die der Initiator anbietet: Der Taxipreis wird durch alle angebotenen Plätze geteilt, einen freien Platz trägt der Initiator. Hat 24 Stunden vor der Abfahrt noch niemand gebucht, kann er die Fahrt kostenlos absagen oder offen lassen.",
    },
    {
      q: "Was zahlt der Initiator?",
      a: "Er zahlt das Taxi direkt beim Fahrer, lädt danach ein Foto vom Taxibeleg hoch und bekommt frühestens 48 Stunden nach der Abfahrt die Anteile der Mitfahrer. Eine Servicegebühr zahlt er nicht. Den Taxipreis trägt er zu gleichen Teilen wie alle anderen, bei vier Plätzen von Kiel zum Flughafen und {HAM:kiel.richtpreis_to_hub} also {HAM:kiel.p4_seat}. Kostet das Taxi mehr als die Puffergrenze von {HAM:kiel.cap_to_hub}, teilen alle den Mehrbetrag zu gleichen Teilen, bis zur Höchstgrenze von {HAM:kiel.max_fare_to_hub}. Was darüber liegt, trägt der Initiator; auf die Mitfahrenden wird nie mehr als die Höchstgrenze verteilt. Einen freien Platz trägt er mit, ebenso das Trinkgeld und Kosten nur für ihn. Um eine Fahrt anzulegen, richtest du einmal ein Auszahlungskonto bei unserem Zahlungsdienstleister Stripe ein.",
    },
    {
      q: "Wie bezahle ich?",
      a: "Per Karte, Apple Pay oder Google Pay über Stripe. Lastschrift (SEPA) ist nicht möglich.",
    },
    {
      q: "Kann ich stornieren?",
      a: "Bis 24 Stunden vor der Abfahrt kostenlos, du bekommst alles zurück, was du bezahlt hast. Stornierst du später, rechnen wir deinen Platz nach dem Taxibeleg ab, als wärst du mitgefahren. Was von deiner Vorauszahlung nicht gebraucht wird, bekommst du zurück. Kostet das Taxi mehr als die Puffergrenze (Richtpreis plus {buffer_percent}), zahlst du wie alle deinen Teil nach, höchstens den Höchstbetrag der Nachzahlung, den wir dir bei der Buchung nennen. Wird dein Platz neu gebucht, bekommst du deinen Fahrtanteil zurück; die Servicegebühr bleibt bei uns.",
    },
    {
      q: "Was ist, wenn mein Flug Verspätung hat?",
      a: "Trag deine Flugnummer in der Fahrt ein, damit die anderen wissen, wann du landest. Landet dein Flug später, wartet die Gruppe bis {wait_minutes} nach der Landung, spätestens bis {wait_max_minutes} nach der Abfahrtszeit. Wird es noch später, sag im Gruppenchat Bescheid; eine längere Wartezeit könnt ihr dort vereinbaren. Kommst du gar nicht, rechnen wir deinen Platz wie bei einer späten Stornierung nach dem Taxibeleg ab. Plan deshalb beim Anlegen oder Buchen etwas Puffer zwischen Landung und Abfahrt ein.",
    },
    {
      q: "Welche Strecken gibt es?",
      a: "{airports_count} Flughäfen und {routes_count} Strecken in Deutschland, jede in beide Richtungen. Die Liste mit allen Preisen steht unter Flughäfen.",
    },
  ],
};

export default homeFaq;
