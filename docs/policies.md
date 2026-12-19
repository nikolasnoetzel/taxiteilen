# TaxiTeilen — Storno- & Auszahlungsregeln (Policy v2)

**Dieses Dokument ist die verbindliche Quelle für alle Geld-Regeln.**
Es wird im Code erzwungen durch `supabase/functions/_shared/policy.ts`
(Fristen), `supabase/functions/_shared/pricing.ts` (Gebühren) und
`supabase/functions/_shared/money.ts` (wer welches Geld bekommt:
Auszahlungs-Regel `payoutBlocker`, Erstattung, Auflösung, Transfer) und durch
Tests abgesichert (`src/test/policy.test.ts`, `src/test/pricing.test.ts`,
`src/test/lifecycle.sim.test.ts` mit Geld-Erhaltungssatz).
Änderungen an Regeln: zuerst hier ändern, dann Code + Tests anpassen — im selben PR.
Stand: 11.12.2026. Ergänzt am 12.12.2026 um die Beleg-Abrechnung (P9 bis P14,
Abschnitt „Beleg-Abrechnung" unten). Sie ist gebaut, aber ausgeschaltet und
gilt erst ab Einschalten der Beleg-Abrechnung. Bis dahin gilt für jede Fahrt
nur dieser Teil bis zum Abschnitt „Beleg-Abrechnung".

## Rollen & Geldfluss

- **Initiator:** legt die Fahrt an, bestellt das Taxi telefonisch, zahlt den
  Fahrer direkt im Taxi. Zahlt selbst nichts über die Plattform und erhält die
  Anteile der Mitfahrer **48 h nach Abfahrt** auf sein Stripe-Konto (Connect Express).
- **Mitfahrer:** zahlt beim Beitritt sofort per Karte/Apple Pay/Google Pay
  (Stripe Checkout). Das Geld liegt bis zur Auszahlung auf dem Plattform-Konto.
- **Plattform:** vermittelt, hält das Geld treuhänderisch und behält die Servicegebühr.

## Preis & Gebühren

- **Voraussetzung fürs Erstellen (und für Takeover, P4):** eingerichteter
  Zahlungsempfang — `stripe_connect_account_id` gesetzt **und** Onboarding
  abgeschlossen. Ohne beides lehnen `create-ride`/`takeover-initiator` ab
  (`connect_onboarding_required`).
- Jede Strecke hat einen **Festpreis** (Tabelle `routes`, siehe `docs/routes.md`).
- Angebotene Plätze pro Fahrt: **2–8** (DB-Constraint); der Initiator kann
  1 bis (Plätze−1) davon selbst belegen.
- **Sitzpreis** = Festpreis ÷ Gesamtplätze, bei Fahrt-Erstellung eingefroren
  (Rundungsrest trägt der Initiator).
- Mitfahrer zahlt **Anteil + 15 % Servicegebühr**. Der Initiator erhält den
  vollen Anteil; die Gebühr behält die Plattform.
- Der Sitzpreis hängt an den **angebotenen** Plätzen, nicht an der Auslastung:
  Wer einem 4-Plätze-€120-Taxi beitritt, zahlt immer €34,50 — egal ob die Fahrt
  am Ende zu zweit oder zu viert stattfindet. Das Füllrisiko trägt der
  Initiator (jeder Mitfahrer reduziert seine Kosten strikt).

**Beispiel:** Strecke €120, 4 Plätze → Sitzpreis €30, Mitfahrer zahlt €34,50.
Bei 3 Mitfahrern: Plattform nimmt €103,50 ein, zahlt €90 an den Initiator aus,
behält €13,50 (abzüglich Stripe-Kosten). Der Initiator zahlt dem Fahrer €120
und trägt netto €30 — seinen fairen Anteil.

Fahrten mit Richtpreis und Abrechnung nach Taxibeleg (`settlement_model =
'receipt'`) haben eigene Preis-Regeln: Abschnitt „Beleg-Abrechnung" unten
(gilt erst ab Einschalten der Beleg-Abrechnung).

## Regelwerk P1–P8

| # | Wer | Wann | Geld | Konsequenz |
|---|-----|------|------|-----------|
| **P1** | Mitfahrer storniert | **≥ 24 h** vor Abfahrt | Volle Rückerstattung (Anteil + Gebühr) | Platz wird wieder frei, Initiator wird informiert |
| **P2** | Mitfahrer storniert | **< 24 h** | Keine Rückerstattung. Anteil → Initiator (bei Auszahlung), Gebühr → Plattform | — |
| **P3** | Mitfahrer erscheint nicht | Abfahrt | wie P2 | Initiator markiert No-Show nach der Abfahrt bis 48 h danach (`payout_due_at`), nur solange die Fahrt besteht (`open`/`locked`) und nie den eigenen Platz. Der Mitfahrer bekommt genau eine Mail und kann per Meldung (P8) widersprechen |
| **P4** | Initiator storniert | **≥ 24 h** | **Takeover-Fenster** (12 h, endet spätestens am 24-h-Cutoff): Ein aktiver Mitfahrer mit eingerichtetem Zahlungsempfang kann übernehmen — sein eigener Beitrag wird erstattet, die übrigen Anteile gehen später an ihn. Übernimmt niemand: Auflösung + volle Rückerstattung an alle. Gibt es keine aktiven bezahlten Mitfahrer oder wäre das Fenster kürzer als 10 min: sofort Auflösung | Kein Strike |
| **P5** | Initiator storniert / No-Show | **< 24 h** | Volle Rückerstattung an alle Mitfahrer | **Strike** für den Initiator; 3 Strikes ⇒ Konto gesperrt (`profiles.blocked_at`) |
| **P6** | Fahrt bleibt leer | T-24 h: 0 zahlende Mitfahrer | Kein Geld im Spiel | Initiator erhält Wahl-E-Mail: absagen oder offen lassen. Bei Abfahrt ohne Mitfahrer: Auto-Absage, keinerlei Kosten |
| **P7** | Plattform storniert / Initiator-No-Show | **bis zur Auszahlung** (Fahrt noch nicht `completed`) | Volle Rückerstattung an alle | Admin löst über `resolve-dispute` mit `resolved_dissolve` auf (optional mit Strike `no_show_initiator`, höchstens einer pro Fahrt). Nach der Auszahlung lehnt `resolve-dispute` das ab (`payout_already_done`): dann bleibt nur „Auszahlung freigeben", Geld bewegt nur noch ein Admin von Hand im Stripe-Dashboard |
| **P8** | Problem gemeldet („Fahrt fand nicht statt") | bis 48 h nach Abfahrt (`payout_due_at`), nicht mehr nach der Auszahlung | **Auszahlung der ganzen Gruppe pausiert**, bis ein Admin entscheidet: `resolved_refund` (Melder wird erstattet), `resolved_payout` (Auszahlung läuft) oder `resolved_dissolve` (P7) | Kartenrückbuchungen und Teilerstattungen im Stripe-Dashboard erzeugen automatisch einen Fall (siehe unten) |

**Auflösungs-Regel:** Wird eine Fahrt aufgelöst (P4-Fenster abgelaufen, P5, P6, P7),
werden **auch einbehaltene (`retained`) Beträge voll erstattet** — Einbehaltenes steht
dem Initiator nur zu, wenn die Fahrt stattfindet. Offene Checkout-Sessions werden beim
Auflösen/Stornieren aktiv beendet; zahlt jemand dennoch „zu spät" (Race), erstattet der
Stripe-Webhook automatisch (Backstop: Geld ohne Sitzplatz wird immer sofort refundiert).
Ein Strike für den Initiator (P5) gibt es nur, wenn zum Absagezeitpunkt <24 h aktive,
bezahlte Mitfahrer betroffen waren. Nach der Abfahrt kann der Initiator nicht mehr
absagen (`group_not_cancellable`) — dann gelten P3, P7 und P8.

**Spät-Storno eines unbezahlten Platzes (Entscheidung 11.12.2026):** Der Einbehalt (P2)
gilt nur für einen Platz, der beim Stornieren schon bezahlt war. `cancel-membership`
setzt eine bezahlte Zahlung erst auf `retained` und storniert danach den Platz; einem
Mitfahrer ohne abgeschlossene Zahlung sagt es „dir wird nichts berechnet". Steht neben
einem `cancelled_late`-Platz trotzdem eine Zahlung `paid`, wurde der Checkout erst nach
dem Storno (oder im Wettlauf damit) abgeschlossen. Dieses Geld wird **voll erstattet**
(Stripe-Webhook, wie jedes Geld ohne Platz) und nie ausgezahlt (`payoutBlocker`:
`paid_after_late_cancel`).

### Zahlungsstatus

| Status | Bedeutung |
|---|---|
| `requires_payment` | Checkout offen, nichts berechnet |
| `failed` | Checkout abgebrochen oder abgelaufen, nichts berechnet |
| `paid` | bezahlt, Geld liegt auf dem Plattform-Konto |
| `retained` | einbehalten (P2/P3), geht bei der Auszahlung an den Initiator |
| `transfer_failed` | Transfer gescheitert, wird erneut versucht; Geld liegt noch auf dem Plattform-Konto |
| `transferred` | Anteil an den Initiator überwiesen |
| `refunded` | voll erstattet — oder Rückbuchung verloren (die Bank hat erstattet, siehe unten) |

„Gehaltenes Geld" sind `paid`, `retained` und `transfer_failed` (`HELD_STATUSES`):
nur dieses Geld darf ausgezahlt oder erstattet werden. Jede Geld-Änderung ist ein
bewachtes Update auf den zuvor gelesenen Status, jeder Stripe-Aufruf hat einen
Idempotency-Key, der für denselben Vorgang gleich bleibt (Erstattung `refund-<payment id>`).

### Auszahlung im Detail (`cron-payout`, alle 15 min)

- Ausgezahlt werden Fahrten im Status `locked`, deren `payout_due_at` (Abfahrt + 48 h)
  erreicht ist und für die kein Fall offen ist.
- Ausgezahlt wird nur, was die Regeln dem Initiator zuweisen (`payoutBlocker`):
  Plätze `active` und `no_show` (P3), `cancelled_late` nur mit einbehaltener Zahlung
  (P2). Nie ausgezahlt werden Zahlungen neben `cancelled_free`, abgelaufenen oder
  offenen Reservierungen und die eigene Zahlung eines Übernehmers (P4) — dieses Geld
  steht dem Mitfahrer zu. Die eigene Zahlung des Übernehmers erstattet der Cron
  direkt; anderes Geld ohne Platz erstattet der Stripe-Webhook (notfalls ein Admin
  per voller Erstattung im Stripe-Dashboard). Solange es nicht erstattet ist, bleibt
  die Fahrt `locked`; die übrigen Anteile werden trotzdem ausgezahlt.
- Vor jedem einzelnen Transfer: Fahrt-Status und offene Fälle neu prüfen, Zahlung neu
  lesen, und bei Stripe nach einem schon bestehenden Transfer genau dieser Zahlung
  suchen (`transfer_group` = Fahrt-ID, `metadata.payment_id`). Ein Transfer, dessen
  Antwort oder DB-Eintrag verloren ging, wird nachgetragen, nicht doppelt gezahlt.
- **`transfer_failed`:** Lehnt Stripe den Transfer ab (z. B. weil das verfügbare
  Guthaben für einen Transfer ohne `source_transaction` oder auf eine schon verfügbare
  Zahlung nicht reicht; dann steht der Posten zusätzlich in `money_waits`), wird die Zahlung `transfer_failed` — nur wenn sie noch im gelesenen
  Status ist, eine inzwischen gelandete Erstattung wird nie überschrieben. Die Fahrt
  bleibt `locked`, der nächste Lauf versucht es erneut: erst die Stripe-Suche, dann
  ein Transfer mit neuem Idempotency-Key (Stripe würde einen gecachten Fehler sonst
  24 h lang wiederholen). `transfer_failed` bleibt gehaltenes Geld: Eine Erstattung
  sucht vorher bei Stripe nach einem Transfer, eine volle Erstattung im Dashboard setzt
  die Zahlung auf `refunded`. Einen Transfer, den ein Admin vollständig zurückgebucht
  hat, zahlt der Cron nicht von selbst neu aus — die Fahrt bleibt offen, bis ein Admin
  entscheidet (z. B. volle Erstattung im Stripe-Dashboard).
- Erst wenn nichts mehr offen ist, wird die Fahrt `completed`, und der Initiator
  bekommt die Mail `payout_sent` mit der Gesamtsumme.

**Aufräum-Lauf (Refund-Sweep):** Nach den Auszahlungen erstattet derselbe Cron Geld,
das die Regeln schon den Mitfahrern zusprechen, das aber noch auf dem Plattform-Konto
liegt: gehaltene Zahlungen auf aufgelösten (`cancelled`) Fahrten — eine Auflösung
storniert zuerst und erstattet danach, was dabei scheiterte, wird hier nachgeholt — und
die eigene Zahlung eines Übernehmers (P4), deren Erstattung in `takeover-initiator`
scheiterte. Fahrten mit offenem Fall bleiben dem Admin überlassen. Vor jeder Erstattung
wird bei Stripe nach einem Transfer gesucht; steht einer, wird nichts erstattet
(`sweep_needs_admin` im Cron-Ergebnis).

### Blockierte Auszahlung (`payout_blocked`)

Fehlt zum Auszahlungszeitpunkt das Connect-Konto des Initiators oder ist es
unvollständig (z. B. nachträglich von Stripe eingeschränkt), überspringt
`cron-payout` die Gruppe und schickt dem Initiator **einmalig** eine
`payout_blocked`-Mail. Die Anteile bleiben auf dem Plattform-Konto liegen,
bis das Konto repariert ist — der Cron holt die Auszahlung dann automatisch
nach. Meldet sich der Initiator nicht, bleibt das Geld unbegrenzt geparkt;
Eskalation (z. B. Rückerstattung an die Mitfahrer nach X Wochen) ist eine
bewusst offene Admin-Entscheidung. Heute geht sie nur von Hand (volle Erstattung
im Stripe-Dashboard, der Webhook setzt die Zahlung dann auf `refunded`):
`resolve-dispute` braucht einen offenen Fall, und nach `payout_due_at` kann
niemand mehr melden.

### Feste Parameter (in `policy.ts`)

| Parameter | Wert |
|---|---|
| Kostenlose Stornierung bis | 24 h vor Abfahrt |
| Auszahlung an Initiator | 48 h nach Abfahrt (Dispute-Fenster) |
| Meldefrist (P8) / No-Show markieren (P3) | bis 48 h nach Abfahrt (`payout_due_at`) |
| Takeover-Fenster | 12 h (max. bis zum 24-h-Cutoff) |
| Checkout-Session / Seat-Reservierung | 35 min / 45 min (Session endet immer vor der Reservierung) |
| Mindestvorlauf für Erstellen/Beitreten | 60 min |
| Strikes bis Sperrung | 3 |
| Servicegebühr | 15 % |
| Zahlungsmethoden | Karte, Apple Pay, Google Pay — **kein SEPA** (8-Wochen-Rückbuchungsrecht kollidiert mit Einbehalt) |

## Meldungen und Admin-Entscheidungen (P7/P8)

- **Wer melden darf** (`open-dispute`): Mitfahrer mit Platz `active`, `no_show` oder
  `cancelled_late` und der Initiator, solange die Fahrt seine ist (`open`/`locked`).
  Wer während eines Übernahme-Fensters (P4) als Initiator ausgestiegen ist, und der
  Initiator einer aufgelösten Fahrt melden nicht (`not_a_member`).
- **Frist:** bis `payout_due_at` (Abfahrt + 48 h), danach `dispute_window_closed`.
  Nach der Auszahlung (`completed`) antwortet die Function `payout_already_done`.
- **Eine offene Meldung pro Person und Fahrt** (`dispute_already_open`, abgesichert
  durch den Unique-Index `idx_disputes_one_open_user_report`).
- **Wirkung:** Jeder offene Fall pausiert die Auszahlung der ganzen Fahrt;
  `cron-payout` prüft das vor jedem einzelnen Transfer erneut.
- **Mails:** Melder und Initiator (solange die Fahrt seine ist) bekommen eine
  Eingangs-Mail, nach der Entscheidung je eine Entscheidungs-Mail.

**Entscheidungen** (`resolve-dispute`, nur `profiles.is_admin`, Oberfläche `/admin`):

| Entscheidung | Knopf | Wirkung |
|---|---|---|
| `resolved_payout` | „Auszahlung freigeben" | Fall geschlossen; `cron-payout` zahlt beim nächsten Lauf aus, wenn kein anderer Fall offen ist. Auf einer schon ausgezahlten Fahrt die einzige mögliche Entscheidung |
| `resolved_refund` | „Melder erstatten" (bei automatischen Fällen „Mitfahrer erstatten") | Alle gehaltenen Zahlungen des Melders werden voll erstattet; ihr Anteil wird nicht ausgezahlt. Bei einer Teilerstattung aus dem Dashboard: der Restbetrag |
| `resolved_dissolve` | „Fahrt auflösen" | P7 nach der Auflösungs-Regel, optional mit Strike. Erstattungen, die dabei vorübergehend scheitern, holt der Aufräum-Lauf nach |
| `resolved_chargeback_lost` | „Rückbuchung verloren" | Nur für Kartenrückbuchungen (siehe unten); gespeichert als `resolved_refund` |

Für alle Entscheidungen gilt:

- **Erst das Geld, dann der Fall.** Jeder Schritt ist wiederholbar. Schlägt nur das
  Schließen des Falls fehl (`update_failed`), wählt der Admin **dieselbe** Entscheidung
  noch einmal: Erstattungen laufen pro Zahlung mit festem Idempotency-Key, Strike und
  Mails kommen erst nach dem erfolgreichen Schließen und nur einmal.
- **Schon ausgezahlt?** Vor jeder Erstattung schlägt `resolve-dispute` jede betroffene
  Zahlung bei Stripe nach. Liegt ein Anteil schon beim Initiator — auch über einen
  Transfer, dessen DB-Eintrag verloren ging —, wird **nichts** erstattet, der Transfer
  wird vermerkt und der Fall bleibt offen (`transfer_exists_check_by_hand`, auch bei
  Doppelklick oder Wiederholung). Weiter geht es so: den Transfer im Stripe-Dashboard
  vollständig zurückbuchen und dieselbe Entscheidung noch einmal wählen — oder den Fall
  mit „Auszahlung freigeben" schließen. Ein vollständig zurückgebuchter Transfer zählt
  nicht als ausgezahlt (`transfers.status = 'reversed'`).

### Automatische Fälle (`disputes.source`)

`stripe-webhook` legt in zwei Fällen selbst einen Fall an. `raised_by` ist dann der
betroffene Mitfahrer, nicht ein Melder:

| Auslöser | `source` | `reason` beginnt mit |
|---|---|---|
| Kartenrückbuchung (`charge.dispute.created`) | `stripe_chargeback` | `Stripe chargeback (<Stripe-Dispute-ID>)` |
| Teilerstattung im Stripe-Dashboard (`charge.refunded`, nicht voll) | `stripe_partial_refund` | `Stripe-Teilerstattung (<Charge-ID>): …` |

- Sie zählen nicht als Meldung des Mitfahrers (er kann zusätzlich selbst melden), und
  niemand bekommt eine Antwort als „Melder".
- Pro Rückbuchung bzw. pro (Charge, erstatteter Gesamtbetrag) gibt es genau einen Fall;
  ein erneut zugestelltes Event öffnet keinen zweiten und pausiert keine schon
  freigegebene Auszahlung erneut.
- **Erkennung:** `resolve-dispute` und `/admin` erkennen automatische Fälle an `source`
  und — auch ohne die Migration `20261211090000_dispute_integrity` — am Präfix von
  `reason`. Die Migration ordnet Bestandszeilen und Inserts des alten Webhooks über
  dieselben Präfixe zu (Trigger `disputes_classify_source`), und `open-dispute` stellt
  Nutzertexten mit diesen Präfixen „Meldung: " voran. Die Präfixe deshalb nie ändern.

### Kartenrückbuchungen (Chargebacks)

Solange eine Rückbuchung läuft, lehnt Stripe jede Erstattung dieser Zahlung ab; über das
Geld entscheidet die Bank. Deshalb gibt es für einen Rückbuchungs-Fall kein „Erstatten"
und kein „Auflösen" (`chargeback_decision_required`), sondern:

- **„Auszahlung freigeben"** (`resolved_payout`): Rückbuchung gewonnen, oder die
  Plattform trägt den Verlust — der Anteil geht normal an den Initiator.
- **„Rückbuchung verloren"** (`resolved_chargeback_lost`): erst wenn Stripe die
  Rückbuchung als `lost` führt (verloren oder akzeptiert, sonst `chargeback_not_lost`).
  Die Bank hat dem Mitfahrer das Geld schon zurückgegeben: Die Zahlung wird **ohne**
  Stripe-Erstattung als `refunded` markiert und nie ausgezahlt; der Initiator erfährt,
  dass dieser Anteil entfällt. Ist der Anteil schon überwiesen, antwortet die Function
  `payout_already_done`: den Transfer im Dashboard vollständig zurückbuchen und dann
  noch einmal „Rückbuchung verloren" wählen — oder „Auszahlung freigeben".

Weitere Regeln:

- Eine Erstattungs-Entscheidung zu einer anderen Meldung desselben Mitfahrers wartet,
  bis seine Rückbuchung entschieden ist (`chargeback_open`).
- Löst ein Admin eine Fahrt mit laufender Rückbuchung auf, bleibt genau diese Zahlung
  unerstattet (Stripe verweigert es); das entscheidet die Bank (`chargeback_pending` in
  der Antwort).
- Rückbuchung nach der Auszahlung (Fahrt `completed`): Der Fall wird trotzdem angelegt,
  der Anteil liegt aber schon beim Initiator. Der Admin schließt ihn mit „Auszahlung
  freigeben" (die Plattform trägt den Verlust) oder bucht den Transfer zusätzlich von
  Hand im Stripe-Dashboard zurück.

### Erstattungen von Hand im Stripe-Dashboard

- **Volle Erstattung:** `charge.refunded` setzt die Zahlung auf `refunded` (aus `paid`,
  `retained` oder `transfer_failed`); sie wird nie ausgezahlt. War der Anteil schon
  überwiesen, schreibt der Webhook nur ein Log — den Transfer von Hand zurückbuchen.
- **Teilerstattung:** Die Zahlung bleibt unverändert, ein automatischer Fall
  (`stripe_partial_refund`) pausiert die Auszahlung. „Mitfahrer erstatten" erstattet den
  Restbetrag; „Auszahlung freigeben" zahlt den vollen Anteil aus, der teilerstattete
  Betrag ist dann Kosten der Plattform. Bei einer schon überwiesenen Zahlung: nur Log.

## Beleg-Abrechnung (P9 bis P15)

> **Gilt erst ab Einschalten der Beleg-Abrechnung.** Stand 17.12.2026: gebaut,
> aber ausgeschaltet (`settlement_config.receipt_model_enabled = false`). Bis
> dahin gelten für jede Fahrt nur die Regeln oben (fester Sitzpreis). Nach dem
> Einschalten ist die Beleg-Abrechnung das **einzige Modell für neue Fahrten**
> (`ride_groups.settlement_model = 'receipt'`, beim Anlegen eingefroren); jede
> vorher angelegte Fahrt bleibt für immer `fixed` und wird nach den Regeln oben
> zu Ende abgerechnet. Es gibt noch keine echten Nutzer, deshalb braucht es
> weder eine AGB-Mitteilung mit Frist noch eine Übergangsregel. Eingeschaltet
> wird erst nach den Freigaben in `docs/settlement.md` (Anwalt, Steuerberater).
>
> **Demokratische Abrechnung (Entscheidung Inhaber 17.12.2026, Regelversion 2).**
> Mehrkosten tragen alle gleich, der Initiator bleibt nie auf Mehrkosten sitzen:
> Puffer 20 %, der echte Fahrpreis wird gleichmäßig auf alle Plätze verteilt
> (auch den eigenen Platz des Initiators), über der Obergrenze per
> Nachbelastung (P15). Die Regelversion wird pro Fahrt eingefroren
> (`ride_groups.settlement_rules_version`): Fahrten mit Version 1 (Puffer 10 %,
> Deckel, P13 alt) laufen unverändert zu Ende.

Erzwungen durch `supabase/functions/_shared/settlement.ts` (Rechnung,
Prüfliste, Zustände; im Frontend über `src/lib/settlement.ts`),
`_shared/stripe-settlement.ts` (Erstattungen und Transfers),
`_shared/settlement-flow.ts` und `cron-settlement` (Fristen) sowie die
SQL-Funktionen der Migrationen `20261215100000_receipt_settlement.sql` und
`20261215110000_settlement_lifecycle.sql` (`settlement_transition`,
`set_settlement_refund_status`, Trigger), für die Nachbelastung
`20261217100000_democratic_settlement.sql`, `_shared/stripe-topup.ts`,
`_shared/settlement-topup-cron.ts` und `_shared/stripe-topup-webhook.ts`.
Tests: `src/test/settlement-*.test.ts` (Geld-Erhaltungssatz als Property-Test
über Tausende zufällige Fahrten, mit Nachbelastung in
`src/test/settlement-topup-math.test.ts`).
Betriebshandbuch: `docs/settlement.md`.

### Rollen & Geldfluss (Beleg-Fahrten)

- **Initiator:** wie oben (bestellt und bezahlt das Taxi, braucht einen
  eingerichteten Zahlungsempfang). Nach der Fahrt lädt er ein Foto vom
  Taxibeleg hoch (P10); erst danach wird abgerechnet. Er macht nie Gewinn:
  ausgezahlt werden höchstens die Anteile der Plätze, die nicht seine eigenen
  sind. Beim Anlegen und beim Übernehmen (P4) bestätigt er per Checkbox, dass
  er sich eine Taxameter-Quittung geben lässt und sie hochlädt
  (`receipt_duty_accepted`).
- **Mitfahrer:** zahlt beim Beitritt seinen Anteil am Richtpreis plus 15 %
  Servicegebühr plus 20 % Puffer (P9). Nach der Fahrt wird nach dem Beleg
  abgerechnet und der Rest automatisch erstattet. Kostet das Taxi mehr als
  Richtpreis + 20 %, wird sein gleicher Teil am Mehrbetrag (plus 15 % Gebühr
  darauf) von der beim Beitritt gespeicherten Zahlungsart nachgebucht (P15),
  höchstens bis zu dem Betrag, der im Checkout genannt wurde.
- **Plattform:** hält das Geld bis zur Abrechnung und behält die
  Servicegebühr auf den **Endanteil** (nicht auf den vorläufigen Anteil).
- **AGB:** Wer eine Beleg-Fahrt anlegt, ihr beitritt oder sie übernimmt, muss
  die AGB-Version mit § 5 „Abrechnung nach Beleg" aktiv bestätigt haben
  (`settlement_config.terms_version_receipt`, heute `receipt-2` mit der
  Nachbelastung, gespeichert in `terms_acceptances`). Sonst lehnt der Server
  mit `terms_update_required` ab. Stripe Checkout fragt die Zustimmung
  zusätzlich ab, bei Regelversion 2 ausdrücklich auch die Einwilligung, die
  Zahlungsart für diese Fahrt zu speichern und Mehrkosten bis zum genannten
  Höchstbetrag nachzubuchen (`offsession_consent_version`, heute `topup-1`).
  **Veröffentlicht:** Der Text der Fassung `receipt-2` steht seit 19.12.2026
  in `src/pages/AGB.tsx` (§ 5 Abrechnung nach Beleg, § 6 Beleg und Einspruch,
  § 8 Stornierung, § 12 Verwarnungen). Die anwaltliche Prüfung steht aus.
  `src/test/legal-drafts.test.ts` prüft die Zahlen und Fristen der AGB gegen
  die Parameter in `settlement.ts`, `policy.ts` und `stripe-topup.ts`; wer hier
  eine Regel ändert, passt die AGB im selben PR an.

### Preis & Gebühren (Beleg-Fahrten)

- Jede Strecke hat einen **Richtpreis je Richtung**
  (`routes.richtpreis_to_hub_cents`, `routes.richtpreis_from_hub_cents`): ein
  realistischer Taxipreis Flughafen ↔ Stadtmitte am Tag für ein Taxi. Werte
  je Strecke: `docs/settlement.md`, Anhang A. Ab 5 Plätzen gilt der
  **Großraum-Richtpreis** = Richtpreis + `routes.large_vehicle_surcharge_cents`.
- Bei der Erstellung eingefroren (auf `ride_groups`, danach per Trigger
  unveränderbar): Richtpreis, Plätze, Gebühr (15 %), Puffer (20 %, Fahrten
  mit Regelversion 1: 10 %), Sitzanteil, Sitz-Obergrenze, Regelversion,
  Höchstgrenze der Nachbelastung (`topup_max_pct`, 150 %), Mindestbetrag
  (`topup_min_cents`, 0,50 €) und die Preisspanne
  (`fare_range_low_cents`/`fare_range_high_cents`).
- **Preisspanne:** Mitfahrer sehen neben dem Richtpreis, was das Taxi auf der
  Strecke laut Recherche etwa kostet (`routes.fare_low_*`/`fare_high_*`,
  sonst aus Richtpreis und Obergrenze abgeleitet, `settlementFareRange` in
  `_shared/settlement.ts`). Am größten steht immer „Heute zahlst du“.
- Abgerechnet wird nach P10. Anders als der feste Preis (`docs/routes.md`)
  darf der Richtpreis über dem niedrigsten echten Fahrpreis liegen: Verteilt
  wird am Ende nur der echte Preis laut Beleg, der Initiator macht also auch
  dann keinen Gewinn.
- Fahrten mit festem Sitzpreis (`settlement_model = 'fixed'`): wie oben,
  unverändert.

### P1 bis P8 bei Beleg-Fahrten

| # | Was sich bei Beleg-Fahrten ändert |
|---|---|
| **P1** | Volle Rückerstattung **inklusive Puffer** |
| **P2** | Kein Storno-Erstattungsanspruch auf den Anteil. Abgerechnet wird wie ein mitfahrender Platz nach dem Beleg (P10): Anteil an den Initiator, Gebühr an die Plattform, Puffer und Differenz zurück. **Wird der Platz neu gebucht, bekommt der Stornierende seinen Anteil zurück; die Gebühr bleibt** (bei mehreren Stornos zuerst der früheste) |
| **P3** | wie P2, ohne Neubuchung. No-Show markieren weiter bis `payout_due_at`, aber nie mehr, wenn die Abrechnung schon läuft. Ein No-Show, der nach dem Beleg markiert wird, eskaliert die Prüfung (`no_show_after_receipt`) |
| **P4** | Erstattung der eigenen Zahlung des Übernehmers bzw. Auflösung **inklusive Puffer**. Der Übernehmer bestätigt die AGB und die Belegpflicht |
| **P5** | Volle Rückerstattung **inklusive Puffer** |
| **P6** | unverändert; vor der Auto-Absage wird die Abrechnung auf `void` gesetzt |
| **P7** | Volle Rückerstattung **inklusive Puffer**, möglich bis zum Start der Abrechnung (`executing`) |
| **P8** | Melden bei Beleg-Fahrten **bis zum Start der Abrechnung** (nicht nur bis `payout_due_at`). Mitfahrer haben einen Einstieg „Stimmt etwas nicht?": Gründe zum Beleg gehen an P12, „Fahrt fand nicht statt" und „zu Unrecht als No-Show markiert" an P8 |

Auflösungs-Regel: gilt unverändert (volle Erstattung inklusive Puffer und
einbehaltener Beträge). Vor jeder Auflösung einer Beleg-Fahrt wird zuerst die
Abrechnung auf `void` gesetzt; läuft sie schon (`executing`, `settled`), wird
nicht aufgelöst (`settlement_executing`). So kann eine Auflösung nie mit einer
laufenden Abrechnung zusammentreffen.

### Neubuchung spät stornierter Plätze bei Festpreis-Fahrten (eigener Schalter)

> **Gilt erst ab Einschalten von `settlement_config.fixed_resale_cap_enabled`**
> (aus; fehlt die Zeile, ist er aus). Die Entscheidung des Inhabers steht aus.

Heute zählt `reserve_membership` nur `pending_payment`- und `active`-Plätze.
Ein spät stornierter, einbehaltener Platz (P2) kann deshalb bis 60 min vor
Abfahrt neu gebucht werden, und `cron-payout` zahlt dann beide Anteile aus:
Der Initiator bekommt mehr als die Anteile der Plätze, die nicht seine
eigenen sind (Beispiel 150 €, 4 Plätze: eine Neubuchung, und er fährt
umsonst; zwei Neubuchungen, und er macht 37,50 € Gewinn). Mit dem Schalter gilt
für Festpreis-Fahrten in der P2-Geld-Spalte: **volle Erstattung bei
Neubuchung.** Liegen mehr bezahlte Personen auf der Fahrt (`active`, `no_show`,
einbehaltene `cancelled_late`) als Plätze für Mitfahrer (`N − I`), wird der
Überschuss den spät stornierten Buchungen zugeordnet, früheste Stornierung
zuerst. Eine Buchung mit mindestens einer neu verkauften Person wird ganz
erstattet (Anteil und Gebühr über `refundPayment`; die Plattform verzichtet auf
die Gebühr, weil das feste Modell keine Teilerstattung kennt). Beim Einschalten
gilt das auch für Festpreis-Fahrten, die dann noch nicht ausgezahlt sind
(Fehlerbehebung). Bei Beleg-Fahrten ist die Regel immer an (Formel unten).

### Regelwerk P9 bis P14

| # | Wer | Wann | Geld | Konsequenz |
|---|---|---|---|---|
| **P9** | Mitfahrer bucht (Beleg-Fahrt) | Beitritt | Abbuchung = Anteil am Richtpreis + 15 % Gebühr + Puffer; der Puffer deckt einen Taxipreis bis Richtpreis + 20 % (Regelversion 1: 10 %, nie eine zweite Abbuchung). Bei Regelversion 2 wird die Zahlungsart für diese Fahrt gespeichert (Pflicht, Einwilligung im Checkout mit Höchstbetrag) | Was vom Puffer nicht gebraucht wird, wird automatisch erstattet; Mehrkosten über der Obergrenze nach P15 |
| **P10** | Initiator lädt den Beleg hoch | ab Abfahrt bis 72 h nach der (effektiven) Abfahrt | Verteilt wird der Betrag laut Beleg ohne Trinkgeld und ohne Strecken nur für den Initiator, gleichmäßig auf alle angebotenen Plätze (auch die eigenen des Initiators), höchstens Richtpreis × 1,5 (Regelversion 1: höchstens Richtpreis + 10 %). Pro Buchung: Endanteil + 15 % Gebühr auf den Endanteil; der Rest wird erstattet, ein Mehrbetrag über der Obergrenze nach P15 nachgebucht | Prüfung je nach Modus (zum Start `manual`: ein Admin liest jeden Beleg, außer P13 Satz 2). Abrechnung frühestens 48 h nach Abfahrt und 48 h nach Benachrichtigung der Mitfahrer. Erstattungen warten nicht auf das Auszahlungskonto des Initiators |
| **P11** | Kein Beleg | 72 h nach (effektiver) Abfahrt, oder sofort, wenn der Initiator „Ich habe keinen Beleg" angibt | Alles bleibt auf dem Plattform-Konto | Erinnerungen +2 h und +24 h. Die Mitfahrer werden gefragt, ob die Fahrt stattfand. Der Admin kann entscheiden: verspäteten Beleg prüfen (höchstens Richtpreis), Ersatznachweis prüfen, ohne Beleg mit dem niedrigsten glaubwürdigen Fahrpreis der Strecke und Richtung abrechnen (nur wenn ein Mitfahrer die Fahrt bestätigt; beim zweiten Fall in 180 Tagen 80 % davon) oder auflösen (P7, volle Erstattung inklusive Einbehaltenem). **Ohne Entscheidung entscheidet nach 5 Tagen diese Regel automatisch** (Entscheidung Inhaber 12.12.2026); der Admin muss nicht handeln |
| **P12** | Mitfahrer meldet ein Problem mit dem Beleg | bis Ende der Frist (mindestens 48 h ab Benachrichtigung, nie vor `payout_due_at`); danach 30 Tage Korrekturweg | Abrechnung pausiert | Der Initiator kann einmal Stellung nehmen. Admin entscheidet nach der Beweis-Rangfolge (Taxameter-Ausdruck mit stimmiger TSE vor Taxameter-Foto eines Mitfahrers vor Taxameter-Ausdruck vor App-Beleg vor Ersatznachweis vor Aussage vor handschriftlicher Quittung). Erhöht der Admin den Betrag, beginnt eine neue Frist. Nach 2 abgelehnten Meldungen in 180 Tagen nur noch P8 |
| **P13** | Beleg auffällig | bis zur Abrechnung | Eskalation (Prüfliste in `CHECK_DEFS`, `_shared/settlement.ts`) | **Regelversion 2:** Ein Beleg über der Obergrenze (Richtpreis + 20 %) wird in **jedem** Prüfmodus von einem Admin freigegeben (Bestätigung „Datum, Uhrzeit, Start und Ziel passen zur Fahrt“ und Vorschau der Nachbelastung je Buchung); Regeln und KI geben ihn nie frei. Über Richtpreis × 1,5 entscheidet der Admin: bis zur Grenze verteilen (`approve_at_limit`, den Rest trägt der Initiator), anpassen oder ablehnen. Ab dem zweiten solchen Beleg eines Initiators in 180 Tagen bekommt der Admin einen Hinweis. **Regelversion 1:** liegt der Beleg nur über der Obergrenze und ist sonst unauffällig, wird automatisch bis zur Obergrenze abgerechnet (`approve_capped`), den Rest trägt der Initiator. Keine Kulanzzahlungen der Plattform außer P15 Satz 4 |
| **P14** | Nachgewiesene Fälschung | jederzeit | Korrektur an die Mitfahrer, Forderung gegen den Initiator, Verrechnung mit künftigen Auszahlungen | Strike `receipt_fraud` = sofortige Sperre, offene Abrechnungen eskaliert, künftige Fahrten zur Übernahme (P4), dasselbe Auszahlungskonto wird nicht wieder angenommen (`payout_account_blocked`) |
| **P15** | Fahrpreis über der Obergrenze (Regelversion 2) | nach der Freigabe, frühestens nach Ende der Einspruchsfrist (P12) | Der Mehrbetrag wird gleichmäßig auf alle Plätze verteilt. Jeder Mitfahrer zahlt seinen gleichen Teil plus 15 % Gebühr darauf, per Nachbelastung der gespeicherten Zahlungsart (off-session, höchstens der Betrag aus der Mitteilung und aus dem Checkout). Unter 0,50 € trägt die Plattform den Betrag | Scheitert die Abbuchung oder braucht die Bank eine Bestätigung, bekommt der Mitfahrer einen Zahlungslink über genau den offenen Betrag mit 7 Tagen Frist und Erinnerungen nach 2 und 6 Tagen. Solange sie offen ist, kann er keine neue Fahrt buchen, anlegen oder übernehmen und sein Konto nicht löschen. Nach Fristablauf: Strike `topup_unpaid`, die Forderung bleibt offen, und (**OWNER-FRAGE**, Voreinstellung an: `topup_default_advance_enabled`) die Plattform zahlt dem Initiator den offenen Anteil vor, höchstens bis zur Summe der Gebühren dieser Fahrt. Der Initiator bekommt jeden Anteil, sobald er bezahlt ist |

### Abrechnung nach Beleg im Detail

**Formeln** (ganze Cent; `runde(a ÷ b)` = kaufmännisch, halbe Cent aufwärts;
`aufrunden(a ÷ b)` = nächster ganzer Cent nach oben). Regelversion 2 (neue
Fahrten); die Abweichungen von Regelversion 1 stehen darunter:

```
R       Richtpreis der Fahrt (Richtung; ab 5 Plätzen + Großraum-Zuschlag), eingefroren
N       angebotene Plätze (2 bis 8), inklusive eigener und leerer Plätze des Initiators
I       Personen des (aktuellen) Initiators;  K = N − I Plätze für Mitfahrer
p       Personen einer Buchung

Beim Anlegen:
β       = 20                               Puffer in %
μ       = max(150, 100 + β)                Höchstgrenze in % (topup_max_pct)
s       = aufrunden(R ÷ N)                 Sitzanteil zum Richtpreis
R_cap   = abrunden(R × (100 + β) ÷ 100)    Obergrenze: bis hier deckt der Puffer
R_max   = abrunden(R × μ ÷ 100)            höchster Fahrpreis, der verteilt wird
c       = aufrunden(R_cap ÷ N)             Sitz-Obergrenze

Beim Beitritt (Buchung mit p Personen):
Anteil    = s × p
Gebühr    = runde(Anteil × 15 ÷ 100)
Abbuchung = c × p + runde(c × p × 15 ÷ 100)    = Kosten der Buchung bei R_cap
Puffer    = Abbuchung − Anteil − Gebühr

Nach dem Beleg (beim Start der Abrechnung, einmal pro Zahlung eingefroren):
F         = Betrag laut Beleg − Trinkgeld − Anteil nur für den Initiator
F_eff     = min(F, R_max)        (verspäteter Beleg aus der Wartezeit: min(F, R))
f         = aufrunden(F_eff ÷ N) Endanteil pro Platz
k         = neu verkaufte Personen dieser Buchung (Neubuchungs-Regel, meist 0)
Endanteil = f × (p − k)                      an den Initiator
Endgebühr = runde(f × p × 15 ÷ 100)          an die Plattform (auf alle p Personen)
X         = vor der Abrechnung von Hand erstattet (Stripe-Dashboard)
Lücke     = Abbuchung − Endanteil − Endgebühr
Abrechnungs-Erstattung = max(0, Lücke − X)   zurück auf die Karte
Plattform trägt        = max(0, X − Lücke)

Ist die Lücke negativ (Fahrpreis über R_cap), P15:
Mehr      = −Lücke
Gebühr-Teil = min(Mehr, Endgebühr − runde(c × p × 15 ÷ 100))
Anteil-Teil = Mehr − Gebühr-Teil
Nachbelastung = Mehr, aber 0 unter 0,50 € und höchstens der mitgeteilte
                Betrag; ein gekürzter Betrag verzichtet zuerst auf die Gebühr
Plattform trägt = X + (Mehr − Nachbelastung)
Transfer an den Initiator = Endanteil − Anteil-Teil (sofort) + Anteil-Teil
                            (sobald die Nachbelastung bezahlt ist)

Regelversion 1: β = 10, kein R_max (F_eff = min(F, R_cap)), runde statt
aufrunden, keine Nachbelastung (Lücke ist nie negativ).
```

Immer erfüllt (im Code geprüft, per CHECK in der Datenbank und per
Property-Test): Endanteil + Endgebühr + Erstattung + X = Abbuchung +
Plattform trägt + Nachbelastung, alle Werte ≥ 0. Endanteil + Endgebühr ≤
Abbuchung + Nachbelastung ≤ Kosten bei R_max (**nie mehr als im Checkout
genannt**; Regelversion 1: nie mehr als vorab). Σ Endanteil ≤ f × K (**nie
Gewinn**); sonst bewegt sich kein
Geld, die Abrechnung bekommt den Grund `capacity_invariant` und der Admin einen
Hinweis.

**Neubuchungs-Regel:** `P_held` = Personen aller Buchungen `active`, `no_show`
und einbehaltener `cancelled_late`. Ist `P_held > K`, wird der Überschuss den
spät stornierten Buchungen zugeordnet, früheste Stornierung zuerst
(Gleichstand: Zahlungs-ID); jede nimmt `k = min(Rest, p)` Personen.

**Ohne Beleg:** `F_nr = min(R, niedrigster glaubwürdiger Fahrpreis der Richtung)`
(`routes.fare_low_*_cents`); hatte der Initiator in den letzten 180 Tagen schon
eine Abrechnung ohne Beleg, `abrunden(F_nr × 80 ÷ 100)`. Nur zulässig, wenn ein
Mitfahrer mit aktiver Buchung bestätigt hat, dass die Fahrt stattfand; sonst
Auflösung mit voller Erstattung (inklusive Einbehaltenem). Ein unleserlicher
Beleg bekommt nie diesen Betrag, sondern die Bitte um ein neues Foto.

**Rechenbeispiel** (Regelversion 2: Kiel → Hamburg Airport, Richtpreis
160 €, 4 Plätze, Puffer 20 %, Initiator 1 Platz, drei Mitfahrer mit je 1
Person; genau diese Cent-Werte prüft `src/test/settlement-topup-math.test.ts`).
Heute abgebucht werden je Mitfahrer **55,20 €** (40,00 € Anteil, 6,00 €
Gebühr, 9,20 € Puffer); kostet das Taxi den Richtpreis, zahlt er am Ende
46,00 €. Obergrenze 192 €, höchster verteilter Fahrpreis 240 €. Die Plattform
nimmt beim Beitritt 3 × 55,20 € = 165,60 € ein.

| Fahrpreis F | Status | Endanteil f | Mitfahrer zahlt am Ende | Zurück je Mitfahrer | Nachbelastung je Mitfahrer | Transfer an Initiator | Initiator trägt netto | Gebühren |
|---|---|---|---|---|---|---|---|---|
| 120,00 € | freigegeben | 30,00 € | 34,50 € | **20,70 €** | 0 | 90,00 € | 30,00 € | 13,50 € |
| 160,00 € | freigegeben | 40,00 € | 46,00 € | **9,20 €** | 0 | 120,00 € | 40,00 € | 18,00 € |
| 192,00 € | freigegeben (Obergrenze) | 48,00 € | 55,20 € | **0,00 €** | 0 | 144,00 € | 48,00 € | 21,60 € |
| 210,00 € | Admin-Freigabe über der Obergrenze | 52,50 € | 60,38 € | 0,00 € | **5,18 €** (4,50 € Anteil + 0,68 € Gebühr) | 144,00 € + 3 × 4,50 € = 157,50 € | 52,50 € | 23,64 € |
| 250,00 € | Admin: bis zur Grenze 240 € verteilen | 60,00 € | 69,00 € | 0,00 € | **13,80 €** | 180,00 € | 70,00 € (60,00 € Platz + 10,00 € über 240 €) | 27,00 € |

Jede Zeile: Erstattungen + Transfer + Gebühren = 165,60 € + Nachbelastungen
(bei 210 €: 165,60 € + 3 × 5,18 € = 181,14 € = 157,50 € + 23,64 €). Bei 210 €
trägt jeder Platz, auch der des Initiators, genau ein Viertel: 4 × 52,50 € =
210,00 €. Stripe behält seine Gebühr auf den vollen Betrag und berechnet für
die Teilerstattung nichts extra; die Nachbelastung ist eine eigene Zahlung mit
eigener Stripe-Gebühr.

Mit den echten Richtpreisen (Anhang A in `docs/settlement.md`), 4 Plätze,
1 Person: Kiel → Hamburg Airport (160 €) heute **55,20 €**, voraussichtlich
46,00 €, höchstens 69,00 €; Hamburg Airport → Kiel (170 €, seit 18.12.2026) heute **58,65 €**,
voraussichtlich 48,88 €, höchstens 73,31 €.

**Regelversion 1** (Fahrten, die vorher mit 10 % Puffer angelegt wurden):
Richtpreis 150 €, heute 47,44 €; bei 120 € zurück 12,94 €, bei 150 € zurück
4,31 €, bei 190 € wird bis 165 € verteilt und der Initiator trägt den Rest
(`src/test/settlement-math.test.ts`).

**Neubuchungs-Beispiel** (Regelversion 1, Richtpreis 150 €): Mitfahrer A, B,
C. B storniert 20 h vor Abfahrt (einbehalten), D bucht den frei gewordenen
Platz. `P_held = 4 > K = 3`, also `k = 1` für B. Bei F = 150 €: A, C, D zahlen
je 43,13 € (Erstattung 4,31 €). B: Endanteil 0, Endgebühr 5,63 €, Erstattung
41,81 €. Transfer 3 × 37,50 € = 112,50 € (nicht 150,00 €). Der Initiator trägt
netto 37,50 €.

**Beispiel Teilerstattung von Hand** (Regelversion 1): A hat vorher 10,00 € im Dashboard
zurückbekommen, der Fall wurde mit „Auszahlung freigeben" geschlossen. Bei
F = 150 €: Lücke 4,31 €, X = 10,00 €, Abrechnungs-Erstattung 0, die Plattform
trägt 5,69 €. Der Transfer über 37,50 € läuft ohne `source_transaction` aus dem
Plattform-Guthaben und wartet, bis das freie Plattform-Guthaben reicht; die anderen
Transfers der Fahrt laufen.

**Zustände** (`ride_settlements.status`; nur `settlement_transition` ändert
ihn, mit Versionszähler und Eintrag in `settlement_events`):

| Status | Bedeutung | Beleg hochladen | Geld |
|---|---|---|---|
| `pending_ride` | Fahrt noch nicht abgefahren | nein (ab Abfahrt öffnet ein Upload die Abrechnung selbst) | gehalten |
| `awaiting_receipt` | abgefahren, Beleg fehlt noch | ja | gehalten |
| `extracting` | KI liest den Beleg (nur mit `ai_extraction_enabled`, zum Start aus) | nein | gehalten |
| `in_review` | Beleg da, keine harte Auffälligkeit, wartet auf einen Menschen | einmal ersetzen | gehalten |
| `escalated` | harte Auffälligkeit, Meldung, Widerspruch eines Mitfahrers, verspäteter Beleg oder „kein Beleg" | einmal ersetzen | gehalten |
| `resubmit_requested` | Admin hat ein neues Foto angefordert (Frist 48 h) | ja | gehalten |
| `no_receipt_hold` | 72 h ohne Beleg; Admin entscheidet, sonst nach 5 Tagen die Regel | ja (verspätet, eskaliert) | gehalten |
| `approved` | Betrag entschieden (Admin, Regel oder Backstop), wartet auf `settle_due_at` | nein | gehalten |
| `executing` | Beträge eingefroren, Erstattungen und Transfers laufen | nein | in Bewegung |
| `settled` | Erstattungen und Transfers fertig, Fahrt `completed` | nein | fertig |
| `void` | Fahrt vor der Abrechnung aufgelöst, volle Erstattungen | nein | erstattet |

Aus `executing` geht es nur nach `settled`; `settled` und `void` sind endgültig
(Korrekturen laufen über den Korrekturweg unten, nicht über einen neuen
Status). `settle_due_at = max(payout_due_at, Ende der Meldefrist)` und bleibt
leer, solange die Mail an die Mitfahrer nicht wirklich verschickt wurde (oder
der Admin „Mitfahrer anders informiert" vermerkt), außer es gibt keinen
Mitfahrer mit gehaltener Zahlung.

**Ablauf der Abrechnung** (`cron-payout`, alle 15 min, in zwei Hälften):

1. **Start** (`approved` → `executing`): nur wenn `settle_due_at` erreicht ist,
   kein Fall (P8) und keine Meldung offen, der Initiator nicht gesperrt und die
   Fahrt `locked` ist. Das Stripe-Guthaben spielt für den Start keine Rolle.
2. **Einfrieren** (einmal pro Zahlung, vor jedem Geld-Aufruf): Charge bei
   Stripe lesen. Läuft eine Rückbuchung, wird die Zahlung `blocked_chargeback`,
   sonst `prior_refunded_cents` = bisher erstattet. Beträge nach den Formeln
   speichern; ein eingefrorener Wert wird nie neu berechnet. Dann die Prüfung
   Σ Endanteil ≤ f × K.
3. **Erstattungs-Hälfte** (wartet nur auf: kein offener Fall, keine offene
   Meldung, keine laufende Rückbuchung): bei Stripe suchen, Rückbuchung erneut
   prüfen, Erstattung anlegen (ohne Guthaben-Prüfung), Status und `pending_reason`
   aus dem Refund-Objekt übernehmen. Lehnt Stripe eine Erstattung mangels Guthaben
   ab, wartet nur diese eine (Eintrag in `money_waits`, der nächste Lauf versucht
   es mit neuem Key). Hält Stripe sie zurück (`pending_reason`
   `insufficient_funds`), steht sie ebenfalls in `money_waits` und Stripe schickt
   sie selbst, sobald das Guthaben reicht. Die Mail `settlement_result_rider`
   geht je Buchung einmal raus, sobald ihre Erstattung angelegt ist oder wartet
   (dann mit dem voraussichtlichen Datum, an dem die Zahlung bei Stripe verbucht
   ist). Sind alle Erstattungen angestoßen: `refunds_done_at`.
4. **Transfer-Hälfte** (zusätzlich: Auszahlungskonto bereit, keine
   Auszahlungssperre, Initiator nicht gesperrt): Transfer = Endanteil minus
   offene Forderung gegen den Initiator; `source_transaction` = Charge, außer
   die Plattform trägt eine Teilerstattung. Transfers mit `source_transaction`
   gehen ohne Guthaben-Prüfung im ersten Lauf nach `settle_due_at` raus, auch
   wenn die Zahlungen bei Stripe noch nicht verbucht sind. Ein Transfer über 0
   wird ohne Stripe-Aufruf als erledigt vermerkt. Dann `transfers_done_at` und
   die Mail `payout_sent_receipt` (mit dem Tag, an dem Stripe das Geld freigibt).
5. Sind beide Hälften fertig: `settled`, Fahrt `completed`. Ein fehlendes
   Auszahlungskonto hält die Erstattungen der Mitfahrer nicht auf.

**Geld aus dem Plattform-Guthaben** (seit 19.12.2026,
`20261219100000_payout_decoupling.sql`): Erstattungen und Transfers mit
`source_transaction` warten nicht vorab auf das Guthaben, sie gehen im ersten
Lauf an Stripe. Vorher geprüft werden nur Bewegungen, die die Plattform aus
ihrem eigenen Guthaben zahlt:

| Bewegung | Quelle | wartet auf |
|---|---|---|
| Abrechnungs-Erstattung, Stornoerstattung | die Charge der Buchung, solange sie noch nicht verbucht ist; sonst das verfügbare Plattform-Guthaben (dort als `gebunden` reserviert, bis die Erstattung raus ist) | keine Vorprüfung; der einzelne Posten wartet nur, wenn Stripe mangels Guthaben ablehnt (`stripe_balance_refused`) oder die Erstattung zurückhält (`stripe_refund_pending`) |
| Transfer an den Initiator mit `source_transaction` | die Charge der Buchung, solange sie noch nicht verbucht ist; sonst das verfügbare Plattform-Guthaben (als `gebunden` reserviert, bis der Transfer raus ist) | keine Vorprüfung; der einzelne Posten wartet nur, wenn Stripe mangels Guthaben ablehnt (`stripe_balance_refused`) |
| Transfer ohne `source_transaction` (Plattform trägt eine Teilerstattung) | Plattform-Guthaben | freies Guthaben |
| Vorschuss, Verzicht auf eine Nachzahlung | Plattform-Guthaben | freies Guthaben |
| Anteil einer außerhalb von Stripe bezahlten Nachzahlung | Plattform-Guthaben | freies Guthaben |

`frei = verfügbar - gebunden`. `gebunden` (`platform_funds_reserved_cents`)
ist Geld von Mitfahrern und Initiatoren, das schon im verfügbaren Guthaben
liegt und es noch verlassen muss: offene Abrechnungs-Erstattungen, noch nicht
überwiesene Anteile, bezahlte Nachzahlungen ohne Transfer, laufende
Korrekturen. Grundlage ist `payments.charge_available_on` (beim Einfrieren aus
der Stripe-Charge gelesen, sonst in jedem `cron-payout`-Lauf nachgetragen); eine
unbekannte Verfügbarkeit zählt als verfügbar. Eine Zeile, deren Verfügbarkeit
nie gelesen werden kann, bleibt also gebunden. Stornoerstattungen sind nicht
gebunden (Restrisiko: hält Stripe eine solche Erstattung zurück, konkurriert
sie mit Plattform-Posten um dasselbe Guthaben; das verzögert, verliert aber
kein Geld). Alle Plattform-Posten laufen nacheinander unter einem globalen
Lease (`claim_platform_funds_lease`, 600 s) und nur, wenn `frei` den Betrag
deckt. Was wartet, steht je Posten in `money_waits` (eine offene Zeile pro
Posten, Grund `platform_balance`, `stripe_balance_refused` oder
`stripe_refund_pending`) und in /admin unter Belege. Der Admin-Hinweis „Plattform-Guthaben
reicht nicht" kommt höchstens einmal am Tag (Europe/Berlin). Geld der
Mitfahrer und Initiatoren wird nie für Plattform-Posten verwendet.

**Zeitplan des Geldes (live, Deutschland):** Bei `settle_due_at` gehen
Erstattungen und Transfers im selben Lauf raus. Die Erstattung sieht der
Mitfahrer nach 5 bis 10 Werktagen auf seiner Karte; hält Stripe sie zurück,
bis die Zahlung verbucht ist, bis zu 7 Tage später. Das Geld des Initiators
liegt auf seinem Stripe-Konto, bis die Zahlungen der Mitfahrer bei Stripe
verbucht sind (bei neuen Konten 7 Kalendertage nach der Buchung, später 3
Werktage). Danach zahlt Stripe täglich automatisch auf sein Bankkonto aus,
die Gutschrift dauert 1 bis 3 Werktage. Die erste Auszahlung eines neuen
Auszahlungskontos kann etwa 7 Tage nach seiner ersten Live-Zahlung kommen.

Eine Abrechnungs-Erstattung pro Zahlung, Idempotency-Key
`settle-refund-<payment id>` (nach einer Ablehnung wegen Guthaben ab dem
zweiten Versuch `settle-refund-<payment id>-a<n>`), vorher Suche bei Stripe nach
`metadata.kind = 'settlement'`. Unsere Erstattungen (settlement, correction)
erkennt der Webhook am Metadaten-Typ und öffnet keinen Fall. Transfers nutzen
denselben Key und dieselbe Suche wie bei Festpreis-Fahrten.

**Erstattungsstatus** (`payments.settlement_refund_status`; nur aus
Refund-Objekten und den Events `refund.created`, `refund.updated`,
`refund.failed`, nie aus `charge.refunded`):

| Status | Bedeutung |
|---|---|
| `none` | nichts zu erstatten (endgültig) |
| `pending` | fällig oder bei Stripe in Bearbeitung |
| `succeeded` | erstattet (kann bei Karten bis etwa 30 Tage später noch scheitern) |
| `failed`, `canceled` | gescheitert; das Geld liegt wieder auf dem Plattform-Konto, Admin-Hinweis. Der Admin zahlt anders aus und vermerkt `manual_paid` |
| `manual_paid` | außerhalb von Stripe ausgezahlt (`out_of_band_paid_cents`) |
| `blocked_chargeback` | Rückbuchung läuft. Gewonnen → `pending` (neuer Versuch mit demselben Key), verloren → `not_needed_chargeback` |
| `not_needed_chargeback` | die Bank hat den ganzen Betrag zurückgegeben, Zahlung `refunded`, kein Transfer |

`failed`, `canceled`, `manual_paid` und `not_needed_chargeback` sind
endgültig: Ein älteres oder späteres Erfolgs-Event überschreibt sie nicht.

**Korrekturweg** (bis 30 Tage nach `settled_at`): Ergibt eine späte Meldung
oder ein Betrugsbefund eine Überzahlung, erstattet die Plattform die
Differenz aus ihrem Guthaben (`metadata.kind = 'correction'`, Key
`correction-<correction id>`, Function `settlement-correction`) und bucht sie
als Forderung gegen den Initiator (`initiator_receivables`). Die Forderung wird
mit seinen nächsten Transfers verrechnet; eine Rückbuchung früherer Transfers
nur, wenn sein Connect-Guthaben reicht. Abschreibungen sind ausdrücklich
(`written_off`). Eine laufende Korrektur zählt zum gebundenen Guthaben.

**Admin-Entscheidungen** (`review-receipt`, nur `profiles.is_admin`; im
`manual`-Modus erst nach der Blind-Lesung, jede mit Grund, offene Meldungen
werden im selben Schritt als berechtigt oder unberechtigt markiert):

| Entscheidung | Wirkung |
|---|---|
| `approve` | Freigeben mit dem selbst abgelesenen Betrag |
| `adjust` | Betrag anpassen, nur aus objektiven Gründen: gelesener Betrag, Trinkgeld, Umweg, Tippfehler, Duplikat |
| `approve_capped` | Regelversion 1: bis zur Obergrenze abrechnen (nur wenn F über R_cap liegt; macht die Regel auch selbst, P13). Bei Regelversion 2 abgelehnt (`decision_not_allowed`) |
| `approve_at_limit` | Regelversion 2, F über R_max: bis R_max verteilen, den Rest trägt der Initiator |
| Freigabe über R_cap (Regelversion 2) | `approve`/`adjust` nur mit `confirm_topup` und `trip_matches`; sonst `topup_confirmation_required` mit der Vorschau der Nachbelastung je Buchung |
| `settle_no_receipt` | ohne Beleg mit `F_nr` abrechnen (nur mit Bestätigung eines Mitfahrers) |
| `resubmit` | neues Foto anfordern (unleserlich, abgeschnitten, falsches Datum) |
| `dissolve` | Fahrt auflösen (P7), optional mit Strike |
| `reopen` | freigegebenen Betrag wieder öffnen, solange die Abrechnung nicht läuft |
| `refund_rider` | einen Mitfahrer voll erstatten (wie P8 `resolved_refund`) |
| `reclassify_no_show` | No-Show-Markierung korrigieren |

Ein Betrugs-Label (`inflated`, `reused`, `other_trip`, `edited_image`) verlangt
den Strike `receipt_fraud` oder eine Begründung, warum nicht.

### Feste Parameter (Beleg-Abrechnung, `settlement_config`)

| Parameter | Wert |
|---|---|
| Puffer | 20 % für neue Fahrten, 10 % bei Regelversion 1 (pro Fahrt eingefroren, `buffer_pct`) |
| Regelversion neuer Fahrten | 2 (`settlement_rules_version`, pro Fahrt eingefroren) |
| Höchstgrenze der Nachbelastung | 150 % des Richtpreises (`topup_max_pct`, mindestens 100 + Puffer, höchstens 300; Puffer und Grenze werden als Paar geprüft) |
| Mindestbetrag der Nachbelastung | 0,50 € (`topup_min_cents`; darunter trägt die Plattform) |
| Zahlungslink nach gescheiterter Nachbelastung | 7 Tage (`topup_payment_days`), Erinnerungen nach 2 und 6 Tagen (`topup_reminder_days`) |
| Nach Fristablauf | Strike `topup_unpaid` (`topup_default_strike`, an); Vorschuss an den Initiator bis zur Gebührensumme der Fahrt (`topup_default_advance_enabled`, an, **OWNER-FRAGE**) |
| Einwilligung im Checkout | Fassung `topup-1` (`offsession_consent_version`) |
| Servicegebühr | 15 % auf den Endanteil |
| Beleg-Frist | 72 h nach effektiver Abfahrt (Fahrten vom Flughafen: verschiebt sich mit der gemeldeten Landezeit der Mitfahrer, um höchstens 12 h) |
| Erinnerungen | +2 h und +24 h |
| Frist für Meldungen | 48 h ab tatsächlichem Versand der Mail an die Mitfahrer, nie vor `payout_due_at` |
| Entscheidungsregel ohne Beleg | 5 Tage (120 h) nach Beginn der Wartezeit |
| Neues Foto | 48 h ab Anforderung |
| Beleg ersetzen | 1-mal pro Fahrt |
| Korrekturweg | 30 Tage nach der Abrechnung |
| Zweiter Fall ohne Beleg in 180 Tagen | 80 % des niedrigsten Fahrpreises |
| Meldungen nach 2 abgelehnten in 180 Tagen | nur noch P8 |
| Prüfmodus | `manual` (Regeln und KI vorhanden, aber aus; `legal_gate_version = 0`) |
| Blind-Lesung | 100 % im `manual`-Modus |
| Mails mit Frist (Mitteilung an Mitfahrer) | 24 h Lebensdauer in der Mail-Queue statt 60 min |
| Admin-Sammelmail | 8, 13 und 19 Uhr (Europe/Berlin), nur wenn etwas offen ist |
| Abmeldung von Hinweis-Mails („Mein Konto") | gilt für keine Abrechnungs-Mail: Beleg-Pflicht und -Erinnerungen (`reminder_initiator_receipt`, `receipt_nudge`, `receipt_reminder_*`), Eingang, Meldungen, Ergebnis, Korrektur, Auszahlung und alle Admin-Mails sind transaktional. Abbestellbar ist nur `witness_prompt` (Bitte um ein Taxameter-Foto). Alle Mails zur Nachbelastung (`settlement_topup_initiator`, `topup_*`) sind transaktional |

**Erstattungen von Hand:** Eine Teilerstattung vor der Abrechnung wird bei der
Abrechnung angerechnet (`prior_refunded_cents`); bei „Auszahlung freigeben"
trägt die Plattform den Teil, der über die Abrechnungs-Erstattung hinausgeht.
Eine Teilerstattung von Hand **zusätzlich** zu unserer Abrechnungs-Erstattung
öffnet wie bisher einen automatischen Fall (nur der Betrag über unseren
eigenen Erstattungen zählt).

**Go-live:** Plattform-Auszahlungen bei Stripe auf **manuell**: Vorschüsse,
Verzichte, Transfers ohne `source_transaction` und Geld schon verfügbarer
Zahlungen brauchen verfügbares Guthaben. Abrechnungen warten nicht darauf. Vor
der ersten Live-Zahlung `GET /v1/balance_settings` des **Live**-Kontos lesen:
`payments.payouts.schedule.interval` muss `manual` sein
(`scripts/stripe-bootstrap.mjs --verify` prüft das). Von Hand gilt eine Regel:
Nur auszahlen, wenn in /admin nichts wartet, und dann höchstens den freien
Betrag. Außerdem die Stripe-Kundenmails für Erstattungen aus (unsere Mail
`settlement_result_rider` erklärt die Erstattung). Details:
`docs/stripe-setup.md` und `docs/settlement.md`.

## Warum dieses Zahlungsmodell

Sofortige Abbuchung + „Separate Charges & Transfers": Das Geld liegt bis nach
der Fahrt auf dem Plattform-Konto — dadurch ist jedes Storno eine simple
Stripe-Rückerstattung, die Auszahlung an den Initiator ein einfacher Transfer,
und ein Initiator-Wechsel (P4) berührt Stripe gar nicht. Karten-Vorautorisierungen
(v1) verfallen nach 7 Tagen und sind für Fahrten mit längerem Vorlauf unbrauchbar.
Hinweis Rückerstattungen: Stripe erstattet die eigenen Prozessgebühren nicht
(~1,5 % + €0,25) — dieser Verlust bei P1/P4/P5-Stornos muss die 15%-Marge tragen.
(Entscheidung 26.08.2026: Gebühr von 20 % auf 15 % gesenkt; bei zu hoher
Storno-Quote ggf. neu bewerten.)
