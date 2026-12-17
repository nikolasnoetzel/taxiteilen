import type { AboutContent } from "../types";

/**
 * /ueber-uns. Draft: content-strategy §3.1 gates this page on a complete
 * Impressum (tech-plan §1.4: contact data is still a placeholder).
 */
const about: AboutContent = {
  status: "draft",
  updated: "2026-12-17",
  seo: {
    title: "Über TaxiTeilen: wer dahintersteht und wie Preise entstehen",
    description:
      "Wer TaxiTeilen betreibt, wie wir die Richtpreise der Strecken festlegen und warum wir kein Taxiunternehmen sind.",
    h1: "Über TaxiTeilen",
  },
  intro: [
    "TaxiTeilen ist eine Plattform, auf der sich Reisende ein Taxi vom oder zum Flughafen teilen. Wir vermitteln die Fahrgemeinschaft und wickeln die Zahlung ab. Das Taxi fährt eine örtliche Taxizentrale.",
  ],
  sections: [
    {
      id: "betreiber",
      heading: "Wer TaxiTeilen betreibt",
      paragraphs: [
        "TaxiTeilen wird von der Snohomish Capital UG (haftungsbeschränkt) betrieben, eingetragen beim Amtsgericht München unter HRB 242039. Alle Angaben stehen im Impressum.",
      ],
    },
    {
      id: "preise",
      heading: "Wie die Richtpreise entstehen",
      paragraphs: [
        "Für jede Strecke nennen wir einen Richtpreis für das ganze Taxi, je Richtung. Wo die Stadt einen amtlichen Festpreis vorgibt, nehmen wir ihn; sonst nehmen wir einen Richtwert des Flughafens oder der Stadt oder den veröffentlichten Festpreis einer örtlichen Taxizentrale, oder wir rechnen nach dem amtlichen Taxitarif. Einige Richtpreise, etwa nach Kiel, haben wir selbst geschätzt. Wo es eine amtliche oder veröffentlichte Grundlage gibt, steht sie mit Quelle auf der Seite der Strecke. Bezahlt wird am Ende der echte Preis laut Taxibeleg, zu gleichen Teilen für alle.",
        "Wir verdienen nicht am Fahrpreis. Der Initiator bekommt die Anteile der Mitfahrer vollständig; wir behalten nur die Servicegebühr von {fee_percent}, die Mitfahrer zusätzlich zahlen.",
      ],
    },
    {
      id: "kein-taxiunternehmen",
      heading: "Wir sind kein Taxiunternehmen",
      paragraphs: [
        "Den Beförderungsvertrag schließt ihr mit dem Taxi. Der Initiator bestellt es bei einer der Zentralen, die wir für die Strecke empfehlen, und zahlt den Fahrer direkt.",
      ],
    },
  ],
};

export default about;
