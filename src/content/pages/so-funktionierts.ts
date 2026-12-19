import type { HowItWorksContent } from "../types";

/** /so-funktionierts. Rules from docs/policies.md (Policy v2, Stand 11.12.2026). */
const howItWorks: HowItWorksContent = {
  status: "ready",
  updated: "2026-12-19",
  seo: {
    title: "So funktioniert's: Taxikosten teilen am Flughafen | TaxiTeilen",
    description:
      "Wie du ein Flughafen-Taxi mit TaxiTeilen teilst: Richtpreis vorab, echter Preis laut Beleg zu gleichen Teilen, Puffer zurück, kostenlos stornieren bis 24 Stunden vorher.",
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
      text: "Der Richtpreis der Strecke wird durch die angebotenen Plätze geteilt. Als Mitfahrer zahlst du diesen Anteil plus {fee_percent} Servicegebühr und {buffer_percent} Puffer, per Karte, Apple Pay oder Google Pay. Deine Karte wird dabei für eine mögliche Nachbelastung gespeichert. Bleibt am Ende ein Platz frei, wird dein Anteil nicht teurer.",
    },
    {
      title: "Treffen und einsteigen",
      text: "Der Initiator bestellt das Taxi bei einer der Taxizentralen, die wir für die Strecke empfehlen, und legt den Treffpunkt fest, zum Beispiel den Taxistand im Ankunftsbereich. Im Gruppenchat stimmt ihr euch ab. Wer seine Flugnummer einträgt, zeigt den anderen, wann er landet.",
    },
    {
      title: "Abrechnen",
      text: "Der Initiator zahlt den Fahrer direkt im Taxi. Frühestens 48 Stunden nach der Abfahrt zahlen wir ihm die Anteile der Mitfahrer nach dem geprüften Taxibeleg aus.",
    },
  ],
  exampleRouteKey: "HAM:kiel",
  sections: [
    {
      id: "preis",
      heading: "Was du zahlst",
      paragraphs: [
        "Beispiel Kiel nach {HAM:kiel.hub_name}: Der Richtpreis liegt bei {HAM:kiel.richtpreis_to_hub}. Zu viert zahlst du heute {HAM:kiel.p4_today} und am Ende voraussichtlich {HAM:kiel.p4_expected}. Die Tabelle zeigt, was du bei einem anderen Taxipreis am Ende zahlst.",
        "Kostet das Taxi mehr als {HAM:kiel.cap_to_hub}, zahlen alle den Mehrbetrag zu gleichen Teilen, bis zur Höchstgrenze von {HAM:kiel.max_fare_to_hub}. Jeden Beleg prüft ein Mitarbeiter, bevor abgerechnet wird. Höchstens zahlst du {HAM:kiel.p4_max}.",
        "Eine Fahrt hat zwei bis acht Plätze. Reist du als Initiator zu zweit, belegst du gleich zwei davon selbst; ihr teilt euch dann den Anteil des Initiators.",
      ],
    },
    {
      id: "richtpreis",
      heading: "Woher der Richtpreis kommt",
      paragraphs: [
        "Jede Strecke hat einen Richtpreis für das ganze Taxi, je Richtung. Wo die Stadt einen amtlichen Festpreis festlegt, etwa vom Flughafen München zur Zone Hauptbahnhof, nehmen wir ihn als Richtpreis. Sonst nehmen wir einen Richtwert des Flughafens oder der Stadt oder den veröffentlichten Festpreis einer örtlichen Taxizentrale, oder wir rechnen die Strecke nach dem amtlichen Taxitarif. Einige Richtpreise, etwa nach Kiel, hat TaxiTeilen selbst geschätzt.",
        "Wo es eine amtliche oder veröffentlichte Grundlage gibt, steht sie mit Quelle und Stand auf der Seite der Strecke. Neben dem Richtpreis zeigen wir die Preisspanne, die wir für die Strecke recherchiert haben.",
        "Im Taxi zahlt der Initiator, was der Fahrer verlangt, und lädt danach ein Foto vom Beleg hoch. Abgerechnet wird dieser echte Preis, geteilt durch alle Plätze, auch den des Initiators. Ist das Taxi günstiger als gedacht, bekommst du mehr zurück. Ist es teurer, teilen alle den Mehrbetrag; niemand bleibt allein darauf sitzen.",
      ],
    },
    {
      id: "geld",
      heading: "Was mit deinem Geld passiert",
      paragraphs: ["Du zahlst deinen Anteil beim Buchen. Bis zur Auszahlung liegt das Geld bei uns, nicht beim Initiator."],
      list: [
        "Bis 24 Stunden vor der Abfahrt stornierst du kostenlos und bekommst alles zurück, was du bezahlt hast.",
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
        "Stornierst du weniger als 24 Stunden vor der Abfahrt, rechnen wir deinen Platz nach dem Taxibeleg ab, als wärst du mitgefahren. Was von deiner Vorauszahlung nicht gebraucht wird, bekommst du zurück. Kostet das Taxi mehr als die Puffergrenze (Richtpreis plus {buffer_percent}), zahlst du wie alle deinen Teil nach, höchstens den Höchstbetrag der Nachzahlung, den wir dir bei der Buchung nennen. Wird dein Platz neu gebucht, bekommst du deinen Fahrtanteil zurück; die Servicegebühr bleibt bei uns. Erscheinst du zur Abfahrt nicht, rechnen wir deinen Platz genauso ab, nur ohne Erstattung bei einer Neubuchung. Nicht erschienen ist, wer nicht innerhalb von {wait_minutes} nach der Abfahrtszeit am Treffpunkt ist. Hast du bei einer Fahrt vom Flughafen deine Flugnummer eingetragen und landet dein Flug später, endet die Wartezeit {wait_minutes} nach der Landung, spätestens {wait_max_minutes} nach der Abfahrtszeit. Das kann der Initiator bis 48 Stunden nach der Abfahrt melden, und du kannst widersprechen.",
        "Sagt der Initiator mindestens 24 Stunden vorher ab, kann ein Mitfahrer die Fahrt innerhalb von 12 Stunden übernehmen, spätestens bis 24 Stunden vor der Abfahrt. Dafür braucht er ein eingerichtetes Auszahlungskonto; seinen eigenen Anteil bekommt er zurück. Übernimmt niemand, lösen wir die Fahrt auf und alle bekommen ihr Geld vollständig zurück.",
        "Sagt der Initiator weniger als 24 Stunden vorher ab, bekommen alle Mitfahrer ihr Geld vollständig zurück, und der Initiator erhält eine Verwarnung. Mit der dritten Verwarnung innerhalb von 12 Monaten sperren wir das Konto.",
        "Hat 24 Stunden vor der Abfahrt noch niemand gebucht, fragen wir den Initiator per E-Mail, ob er absagen oder die Fahrt offen lassen will. Bleibt sie bis zur Abfahrt leer, sagen wir sie ab. Es kostet niemanden etwas.",
      ],
    },
  ],
};

export default howItWorks;
