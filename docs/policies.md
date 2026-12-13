# TaxiTeilen — Storno- & Auszahlungsregeln (Policy v2)

**Dieses Dokument ist die verbindliche Quelle für alle Geld-Regeln.**
Es wird im Code erzwungen durch `supabase/functions/_shared/policy.ts`
(Fristen), `supabase/functions/_shared/pricing.ts` (Gebühren) und
`supabase/functions/_shared/money.ts` (wer welches Geld bekommt:
Auszahlungs-Regel `payoutBlocker`, Erstattung, Auflösung, Transfer) und durch
Tests abgesichert (`src/test/policy.test.ts`, `src/test/pricing.test.ts`,
`src/test/lifecycle.sim.test.ts` mit Geld-Erhaltungssatz).
Änderungen an Regeln: zuerst hier ändern, dann Code + Tests anpassen — im selben PR.
Stand: 11.12.2026.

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
- **`transfer_failed`:** Lehnt Stripe den Transfer ab (z. B. Guthaben noch nicht
  verfügbar), wird die Zahlung `transfer_failed` — nur wenn sie noch im gelesenen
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
