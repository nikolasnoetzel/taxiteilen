# Beleg-Abrechnung: Betriebshandbuch

Stand: 17.12.2026 (demokratische Abrechnung, Regelversion 2). **Gebaut, aber
ausgeschaltet.** Auf dem lokalen Branch
`settlement-build` (Commits `49bd3fd` Fundament, `6b204f1` Geldweg,
`1c368a3` Ablauf und Fristen, dazu dieses Handbuch und die Frontend-Stufe).
Nichts davon ist gepusht, deployt oder auf eine Datenbank angewendet.

Für wen: den Betreiber (Inhaber und Admins). Die Regeln selbst stehen in
`docs/policies.md`, Abschnitt „Beleg-Abrechnung (P9 bis P15)"; die
Rechtstexte als Entwurf in `docs/drafts/`. Die Buchstaben in Klammern (A.1,
K.1 usw.) verweisen auf die Spezifikation der Beleg-Abrechnung; die
Code-Kommentare nutzen dieselben Nummern.

## 1. Das Modell in einfachen Worten

Heute hat jede Strecke einen festen Sitzpreis. Liegt der echte Taxipreis
darüber, zahlt der Initiator drauf; liegt er darunter, zahlen die Mitfahrer
zu viel. Die Beleg-Abrechnung ersetzt das für **neue** Fahrten:

1. Jede Strecke hat einen **Richtpreis je Richtung**: was ein Taxi realistisch
   kostet. Ab 5 Plätzen kommt ein Großraum-Zuschlag dazu.
2. Wer mitfährt, zahlt beim Buchen seinen Anteil am Richtpreis, 15 %
   Servicegebühr und **20 % Puffer**. Die Zahlungsart wird dabei für diese
   Fahrt gespeichert (Pflicht, mit Einwilligung im Checkout).
3. Nach der Fahrt lädt der Initiator ein Foto vom Taxibeleg hoch. Ein Admin
   liest den Beleg (zum Start jeden einzelnen).
4. Abgerechnet wird der echte Preis laut Beleg (ohne Trinkgeld),
   gleichmäßig auf **alle** angebotenen Plätze, auch die eigenen des
   Initiators. Jeder zahlt seinen gleichen Anteil plus 15 % Gebühr darauf;
   was vom Puffer übrig bleibt, kommt automatisch zurück. Der Initiator
   bekommt die Anteile der anderen Plätze überwiesen.
5. **Wird das Taxi teurer als Richtpreis + 20 %** (die Obergrenze), wird der
   Mehrbetrag ebenfalls gleichmäßig verteilt: Jeder Mitfahrer zahlt seinen
   gleichen Teil plus 15 % Gebühr darauf per **Nachbelastung** der
   gespeicherten Zahlungsart, der Initiator trägt nur seinen eigenen Platz.
   Verteilt wird höchstens das 1,5-fache des Richtpreises; darüber entscheidet
   ein Admin. Jeder Beleg über der Obergrenze wird von einem Admin
   freigegeben, auch wenn später Regeln oder KI prüfen, und die Mitfahrer
   sehen den Beleg und können widersprechen, bevor abgebucht wird.
6. Klappt die Nachbelastung nicht (Karte abgelehnt, Bank will eine
   Bestätigung), bekommt der Mitfahrer einen Zahlungslink über genau den
   offenen Betrag mit 7 Tagen Frist. Bis er bezahlt, kann er nichts Neues
   buchen und sein Konto nicht löschen. Nach der Frist: Strike, die Forderung
   bleibt, und die Plattform zahlt dem Initiator den offenen Anteil vor
   (höchstens die Gebühren der Fahrt; **Frage an den Inhaber**, Schalter
   `topup_default_advance_enabled`, Voreinstellung an).

Ein Schalter (`receipt_model_enabled`) entscheidet, ob neue Fahrten so
angelegt werden; ist er an, ist die Beleg-Abrechnung das einzige Modell für
neue Fahrten. Jede Fahrt merkt sich Modell und Regelversion beim Anlegen
(`ride_groups.settlement_model`, `settlement_rules_version`, danach
unveränderbar). Alle bestehenden Festpreis-Fahrten laufen genau wie bisher zu
Ende. Fahrten, die mit Regelversion 1 angelegt wurden (Puffer 10 %, Deckel,
den Rest trägt der Initiator), behalten ihre Regeln.

### Das Kiel-Beispiel

Kiel → Flughafen Hamburg, Richtpreis **160 €** (vom Flughafen nach Kiel
210 €), Taxi mit 4 Plätzen, der Initiator sitzt auf einem davon, drei
Mitfahrer mit je einem Platz.

- Anteil am Richtpreis: 160 € / 4 = 40,00 €
- Obergrenze: 160 € + 20 % = 192 €, je Platz 48,00 €
- Höchster verteilter Fahrpreis: 160 € × 1,5 = 240 €, je Platz 60,00 €
- **Heute zahlst du 55,20 €** (40,00 € Anteil + 6,00 € Gebühr + 9,20 €
  Puffer). Voraussichtlich bleiben davon 46,00 €, wenn das Taxi genau den
  Richtpreis kostet. Höchstens kostet dich die Fahrt 69,00 € (also höchstens
  13,80 € Nachbelastung); diesen Betrag nennt der Checkout.

Was nach der Fahrt passiert, je nach Betrag auf dem Beleg:

| Taxipreis laut Beleg | je Mitfahrer am Ende | zurück an jeden Mitfahrer | Nachbelastung je Mitfahrer | an den Initiator (3 Plätze) | Initiator trägt selbst | Gebühren Plattform |
|---|---|---|---|---|---|---|
| 120 € | 34,50 € | 20,70 € | 0 | 90,00 € | 30,00 € | 13,50 € |
| 160 € | 46,00 € | 9,20 € | 0 | 120,00 € | 40,00 € | 18,00 € |
| 192 € | 55,20 € | 0,00 € | 0 | 144,00 € | 48,00 € | 21,60 € |
| 210 € | 60,38 € | 0,00 € | 5,18 € | 157,50 € | 52,50 € | 23,64 € |
| 250 € (Admin: bis 240 €) | 69,00 € | 0,00 € | 13,80 € | 180,00 € | 70,00 € | 27,00 € |

In jeder Zeile geht das Geld genau auf: Endbeträge plus Erstattungen ergeben
das, was abgebucht und nachbelastet wurde. Bei 210 € trägt jeder Platz genau
ein Viertel (52,50 €), auch der des Initiators; von den 5,18 € Nachbelastung
sind 4,50 € Anteil (gehen an den Initiator, sobald bezahlt) und 0,68 € Gebühr.
Bei 250 € liegt der Beleg über dem 1,5-fachen: ein Admin entscheidet, verteilt
werden höchstens 240 €, die 10 € darüber trägt der Initiator. Bucht jemand
zwei Plätze, zahlt er heute 110,40 € (Puffer 18,40 €). Vom Flughafen nach
Kiel (170 € seit 18.12.2026, Obergrenze 204 €) zahlt man heute 58,65 €,
voraussichtlich 48,88 €, höchstens 73,31 €.

**Zeitlicher Ablauf** (Fahrt Mo 14.12.2026 06:30 nach Hamburg, angenommene
Fahrzeit 90 min):

| Wann | Was |
|---|---|
| Mo 06:00 | Hinweis an den Initiator: „Quittung nicht vergessen" |
| Mo 06:30 | Abfahrt; Hochladen ist ab jetzt möglich. Vor 07:24 (Abfahrt + 60 % der Fahrzeit) gilt ein Upload als auffällig und geht in die Prüfung |
| Mo 08:00 | Mitfahrer werden gebeten, am Ziel den Taxameter zu fotografieren (freiwillig) |
| Mo 09:15 | Initiator lädt den Beleg hoch, Mail an die Mitfahrer geht 09:16 raus |
| Mi 06:30 | `payout_due_at` (48 h nach Abfahrt, wie bei Festpreis-Fahrten) |
| Mi 09:16 | Frist für Meldungen endet; ein Admin hat bis hier entschieden (`settle_due_at`) |
| Mi etwa 09:30 | `cron-payout` erstattet und überweist; Mitfahrer sehen die Erstattung nach 5 bis 10 Werktagen auf der Karte |

Ohne Beleg: Erinnerungen Mo 08:30 und Di 06:30, Wartezeit ohne Beleg ab
Do 17.12. 06:30, die Regel ohne Beleg entscheidet Di 22.12. 06:30 (P11).

## 2. Wo was liegt

| Teil | Ort |
|---|---|
| Rechnung, Prüfliste, Zustände (rein, ohne I/O) | `supabase/functions/_shared/settlement.ts`, im Frontend über `src/lib/settlement.ts` |
| Erstattungen, Transfers, Rückbuchungen | `_shared/stripe-settlement.ts`, `_shared/stripe-settlement-webhook.ts`, `_shared/stripe-checkout.ts` |
| Abgleich Stripe gegen Datenbank | `_shared/reconcile-settlement.ts` (nächtlich aus `cron-settlement`) |
| Fristen und Erinnerungen | `cron-settlement` mit `_shared/settlement-cron.ts`, `_shared/settlement-flow.ts` |
| Mails (25 Vorlagen, dazu 6 zur Nachbelastung) | `_shared/emails.ts` (`settlementTemplates`) |
| Nachbelastung (Regelversion 2) | `_shared/stripe-topup.ts` (Abbuchung off-session, Lease, Transfers), `_shared/settlement-topup-cron.ts` (Erinnerungen, Fristablauf, Vorschuss), `_shared/stripe-topup-webhook.ts` (PaymentIntent-, Checkout-, Rückbuchungs- und Erstattungs-Events, Einwilligung `payment_mandates`), `_shared/topup-blocks.ts` (Sperre bei offener Nachzahlung), Functions `topup-checkout` (Zahlungslink) und `admin-topup-action` (Admin-Aktionen) |
| Neue Functions | `submit-receipt`, `declare-no-receipt`, `attest-ride`, `object-receipt`, `respond-objection`, `set-quote`, `review-receipt`, `settlement-correction`, `admin-list-settlements`, `get-receipt-image`, `admin-receipt-image`, `accept-terms`, `set-settlement-config`, `cron-settlement`, `extract-receipt`, `cron-receipt-retention` |
| Geänderte Functions | `create-ride`, `join-ride`, `cron-payout`, `stripe-webhook`, `takeover-initiator`, `cancel-membership`, `cancel-ride`, `mark-no-show`, `open-dispute`, `resolve-dispute`, `cron-lock-rides`, `cron-reminders`, `admin-list-disputes`, `process-email-queue`, `stripe-connect-status`, `stripe-connect-onboarding` |
| Datenbank | Migration `20261217100000_democratic_settlement.sql` (Regelversion 2, Puffer 20 %, Nachbelastung: `payment_mandates`, `settlement_topups`, `settlement_topup_transfers`, Schalter, SQL-Funktionen) nach den Migrationen `20261215100000_receipt_settlement.sql` (Tabellen, Schalter, Strecken-Werte, Rechte, Speicher) und `20261215110000_settlement_lifecycle.sql` (Einreichen, Meldungen, Cron-Jobs, Aufbewahrung); die Frontend-Stufe bringt eigene Lese-Funktionen mit |
| Tests | `src/test/settlement-*.test.ts` (Rechnung mit Property-Tests, Regeln, Zustände, Geldweg mit Stripe-Fakes, Mails, Cron) |
| Stripe-Einrichtung | `scripts/stripe-bootstrap.mjs` (`--dry-run`, `--verify`), `docs/stripe-setup.md` |

Neue Cron-Jobs (kommen mit der Migration `20261215110000`):
`taxiteilen-settlement` alle 10 min (`3-59/10 * * * *`) und
`taxiteilen-receipt-retention` alle 15 min (`2-59/15 * * * *`, damit
Quarantäne-Originale spätestens nach einer Stunde weg sind; die Bereinigung
einer Fahrt läuft nur einmal). Solange der Schalter aus ist,
gibt es keine Beleg-Fahrten und jeder Lauf ist leer. `verify_jwt` ist für
`cron-settlement`, `extract-receipt` und `cron-receipt-retention` aus
(`supabase/config.toml`, Cron-Secret wie bei den anderen Crons).

## 3. Schalter

Alle in `public.settlement_config` (nur Admins lesen, nur `service_role`
schreibt). Jede Änderung landet automatisch in `settlement_events`
(`kind = 'config'`, alter und neuer Wert). Edge Functions lesen die Werte mit
60 s Cache, eine Änderung wirkt also nach spätestens einer Minute.

| Schlüssel | Start | Bedeutung |
|---|---|---|
| `receipt_model_enabled` | `false` | Neue Fahrten als Beleg-Fahrt anlegen. Der Hauptschalter |
| `review_mode` | `"manual"` | `manual`: ein Admin liest jeden Beleg. `rules` und `rules_and_ai` gibt es, sie bleiben aus (Abschnitt 9) |
| `legal_gate_version` | `0` | Rechtliche Freigabe-Stufe. `rules` braucht 1, `rules_and_ai` und `ai_shadow` brauchen 2. Ist sie zu niedrig, arbeitet der Code im Modus `manual` und meldet das dem Admin |
| `ai_shadow` | `false` | KI liest mit, entscheidet nie (K.1 Schritt 11) |
| `ai_extraction_enabled` | `false` | Status `extracting` nutzen (erst mit KI-Anbieter sinnvoll) |
| `blind_read_pct` | `100` | Anteil Blind-Lesung; im Modus `manual` immer 100 |
| `buffer_pct` | `20` | Puffer für neue Fahrten (pro Fahrt eingefroren; die Migration stellt nur den alten Standardwert 10 um) |
| `settlement_rules_version` | `2` | Regelversion neuer Fahrten: 2 = Nachbelastung, 1 = Deckel (pro Fahrt eingefroren) |
| `topup_max_pct` | `150` | Höchster verteilter Fahrpreis in % des Richtpreises (mindestens 100 + Puffer, höchstens 300; `set-settlement-config` prüft das Paar) |
| `topup_min_cents` | `50` | Kleinere Nachbelastungen trägt die Plattform |
| `topup_payment_days` | `7` | Frist des Zahlungslinks |
| `topup_reminder_days` | `[2, 6]` | Erinnerungen nach so vielen Tagen |
| `topup_default_advance_enabled` | `true` | **Frage an den Inhaber.** Nach Fristablauf zahlt die Plattform dem Initiator den offenen Anteil vor, höchstens bis zur Gebührensumme der Fahrt |
| `topup_default_strike` | `true` | Strike `topup_unpaid` nach Fristablauf |
| `offsession_consent_version` | `"topup-1"` | Fassung der Einwilligung im Checkout |
| `terms_version_receipt` | `"receipt-2"` | AGB-Fassung, die vor Beleg-Fahrten bestätigt sein muss (mit Nachbelastung) |
| `image_retention_days` | `180` | Löschfrist der Belegfotos; vorläufig, bis der Steuerberater entscheidet |
| `fixed_resale_cap_enabled` | (keine Zeile = aus) | Neubuchungs-Regel für **Festpreis**-Fahrten (A.6). Unabhängig vom Hauptschalter, nur per SQL (Anhang B), Entscheidung des Inhabers steht aus |

Die übrigen Werte (Fristen, Toleranzen, Sammelmail-Zeiten) stehen mit
Beschreibung in der Tabelle und in `docs/policies.md`, „Feste Parameter
(Beleg-Abrechnung)". Ändern per SQL (Anhang B) oder über die Function
`set-settlement-config` (nur Admins; sie kennt nur die Schlüssel aus
`SETTLEMENT_CONFIG_DEFAULTS` und lehnt einen Prüfmodus ohne passende
`legal_gate_version` mit `legal_gate_missing` ab). Per SQL gibt es diese
Prüfung nicht; der Code fällt dann trotzdem auf `manual` zurück.

## 4. Freigaben vor dem Einschalten (K.1, in dieser Reihenfolge)

Jeder Schritt ist ein Tor: Der nächste beginnt erst, wenn der vorige erledigt
ist. Schritte 4 bis 7 laufen dunkel (Schalter aus) und ändern für Nutzer
nichts; sie dürfen deshalb parallel zu Schritt 1 vorbereitet werden, aber
nicht vor dem Branch-Review.

**Tor vor Schritt 4: erst auf den Live-Stand bringen.** Der Branch
`settlement-build` ist von `ee98f7b` abgezweigt und liegt hinter dem
Live-Branch `claude/taxi-talen-rebuild-rfp67x` („Mein Konto" und weitere
Commits). Wer Functions oder Frontend direkt von diesem Branch ausrollt,
nimmt Live-Funktionen zurück: gespeicherte Karten und Steuer-IDs im Checkout
(`join-ride`), die Abmeldung von optionalen Mails (`enqueueEmail` in
`_shared/emails.ts`, betrifft `cron-reminders` und `cron-lock-rides`), die
Maskierung in `email_send_log` (`process-email-queue`, `log_recipient`) und
die ganze Seite „Mein Konto". Deshalb zuerst `settlement-build` auf den
Live-Branch mergen oder rebasen. Dabei gilt: die Live-Fassung von
`join-ride` (Checkout-Parameter, `createStripeCustomer`), `enqueueEmail`
(Opt-out, `logAs`) und `process-email-queue` bleibt erhalten, die Optionen
werden zu `{ userId, logAs, ttlMinutes, notice }` zusammengeführt, alle
Abrechnungs-Mails bekommen feste Labels in `TRANSACTIONAL_MAIL_LABELS`, und
die Belegpflicht-Erinnerung läuft als `reminder_initiator_receipt`
(transaktional, nicht abbestellbar). Danach `npm run typecheck` (nicht
`npx tsc --noEmit`, das prüft am Repo-Root keine Datei), `npm test` (mit
`account.test.ts` und `mail-labels.test.ts`), `npm run build`,
`npm run check:content`, die Typprüfung aller Edge Functions und den SQL-Test
auf dem zusammengeführten Stand. Erst dieser SHA wird in Schritt 4 bis 7
ausgerollt.

*Stand 13.12.2026:* zusammengeführt auf dem lokalen Branch `settlement-merge`
(Merge-Commit `c0cc82f` auf Live-Stand `2b16481`, noch nicht gepusht). Alle
oben genannten Prüfungen grün, die SQL-Tests mit der ganzen Kette inklusive
`20261213100000_account.sql` und einem zweiten Durchlauf. Abrechnungs-Labels
sind transaktional, variable Labels (`receipt_reminder_*`, `admin_*`) per
Muster in `TRANSACTIONAL_MAIL_LABEL_PATTERNS`; einziges neues optionales Label
ist `witness_prompt` (Taxameter-Foto, nur ein Hinweis). Ausgerollt wird erst
der SHA, den der Review dieses Branches freigibt.

*Nachtrag 13.12.2026 (Review des Merges):* Live-Stand `c283271` (Domain über
Lovable) nachgemergt (`2f5af3b`), danach die Review-Befunde behoben
(`70d5ef7`), danach den Domain-Umzug (`5369ad0`, Ursprung
`https://www.taxi-teilen.de`) nachgemergt (`d1e24da`); der Rückfall-Link der
Admin-Hinweise in `_shared/stripe-settlement-notify.ts` folgt dem neuen
Standard. Behoben: Buchungsbestätigung für
Beleg-Fahrten, Wiederholung verlorener Abrechnungs-Mails, Konto löschen,
Export und `anonymize_account` für Beleg-Fahrten (neue Migration
`20261215130000_account_settlement.sql`), Befangenheit bei
`resolve-dispute`, kein Freitext in `settlement_events`, AGB- und
Datenschutz-Entwurf auf die Live-Fassung vom 12. Dezember 2026 umgestellt
(`src/test/legal-drafts.test.ts` prüft die Zitate).

**Regel direkt vor dem Ausrollen:** den aktuellen Live-Head noch einmal in
`settlement-merge` mergen, damit nichts vom Live-Branch verloren geht:
`git fetch origin && git merge origin/claude/taxi-talen-rebuild-rfp67x`,
danach muss `git merge-base --is-ancestor origin/claude/taxi-talen-rebuild-rfp67x HEAD`
mit Exit-Code 0 enden, und alle Prüfungen oben laufen noch einmal. Gepusht
wird als Fast-Forward auf den Live-Branch, nie mit `--force`.

| # | Schritt | Stand 12.12.2026 |
|---|---|---|
| 1 | **Anwalt und Steuerberater.** Anwalt gibt frei: Preisanzeige („Heute zahlst du 55,20 €" als größte Zahl, „Voraussichtlich 46,00 €" direkt darunter, Preisspanne, Beispieltabelle mit Nachbelastung), Fahrtkarte, Checkout-Texte mit der Einwilligung zur Nachbelastung, AGB § 2, 4, 5, 6, 6a, 7, 8, 9, Datenschutz. Steuerberater entscheidet: Umsatzsteuer auf die Servicegebühr und Aufbewahrung der Belegfotos. Inhaber bestätigt die Abweichungen (Abschnitt 10) | **offen.** Entwürfe: `docs/drafts/agb-beleg-abrechnung.md`, `docs/drafts/datenschutz-belege.md`. P9 bis P15 stehen in `docs/policies.md` (markiert als „gilt erst ab Einschalten") |
| 2 | **Richtpreise je Richtung**, Großraum-Zuschlag, `fare_low`/`fare_high` für alle Strecken; Ziel: höchstens 10 % der Belege über der Obergrenze | **erledigt** im Code (Migration `20261215100000`, Anhang A). Offen: Kiel und Oldenburg mit niedriger Sicherheit, Termine für Tarifänderungen (Anhang A) |
| 3 | **Stripe** (Sandbox und live): Plattform-Auszahlungen **manuell** (Vorschüsse, Verzichte, Transfers ohne `source_transaction` und Geld schon verbuchter Zahlungen brauchen verfügbares Guthaben; Abrechnungen warten nicht darauf; live vor der ersten Zahlung `GET /v1/balance_settings` prüfen: `payments.payouts.schedule.interval = manual`), Kundenmails für Erstattungen aus, AGB-Link für Checkout gesetzt, `node scripts/stripe-bootstrap.mjs` ergänzt die Events `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.closed`, `charge.dispute.funds_reinstated` und für die Nachbelastung `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.requires_action`, `payment_intent.processing` am bestehenden Endpoint, danach `--verify` grün | **offen.** Script fertig und getestet, nie gegen Stripe gelaufen. Schritte in `docs/stripe-setup.md`, „Beleg-Abrechnung" |
| 4 | **Migrationen** anwenden, in Dateinamen-Reihenfolge, jede einzeln (MCP `apply_migration`, nie `supabase db push`): `20261215100000_receipt_settlement.sql`, `20261215110000_settlement_lifecycle.sql`, `20261215120000_settlement_frontend.sql`, `20261215130000_account_settlement.sql`. Alle wiederholbar; Start mit `receipt_model_enabled = false`, `review_mode = 'manual'`, `legal_gate_version = 0` | **erledigt 14.12.2026** (pg_net-Lader, md5 geprüft, Trockenlauf vorher). Bricht die erste mit einer Liste von Zahlungen ab, deren Betrag nicht Anteil + Gebühr + Puffer ist: Liste klären, nicht die Prüfung entfernen. Hinweise `NOTICE` zu Strecken ohne Richtpreis lesen |
| 5 | **`stripe-webhook`** deployen. Muss live sein, bevor es die erste Abrechnungs-Erstattung geben kann (er erkennt unsere Erstattungen und öffnet sonst Fälle) | **erledigt 14.12.2026** (`cc1a366`) |
| 6 | **Alle 41 Functions** (die 25 bestehenden und die 16 neuen), nicht nur die geänderten: die geteilten Module (`_shared/emails.ts`, `email-layout.ts`, `account.ts`, `config.ts`, `customers.ts`, `stripe-checkout.ts` u. a.) haben sich geändert und stecken in mehr Functions, als eine Liste geänderter Functions zeigt. `verify_jwt = false` nur für die Cron- und Webhook-Functions (`supabase/config.toml`; neu: `cron-settlement`, `cron-receipt-retention`, `extract-receipt`), sonst ruft jeder Cron-Lauf 401. Alle am selben SHA, und zwar dem **zusammengeführten** aus dem Tor oben, nie direkt von `settlement-build` (Einzeiler-Import, `docs/ROADMAP.md`, Betriebs-Wissen). Vault: `ADMIN_ALERT_EMAIL` und `SUPPORT_EMAIL` | **Functions erledigt 14.12.2026** (alle 41 an `cc1a366`); Vault-Adressen offen. Ohne `ADMIN_ALERT_EMAIL` gehen Admin-Hinweise nur ins Log. Bis die Functions deployt sind, ruft der neue Cron `taxiteilen-settlement` ins Leere (404 in `net._http_response`, harmlos) |
| 7 | **Frontend**: beide Modelle, Preisanzeige, Upload-, Mitfahrer- und Admin-Ansicht (Reiter „Belege" in `/admin`), AGB-Abfrage über `accept-terms`, „Zu erledigen" | **erledigt 14.12.2026** (Vercel `dpl_6Q9tcrro3Gjn1BCQAZyXEZfJJSP8`). Mit Schalter aus sieht die App aus wie heute |
| 8 | **Migration `20261217100000_democratic_settlement.sql`** anwenden und alle Functions neu deployen (neu: `topup-checkout`, `admin-topup-action`, beide mit JWT); Stripe-Events der Nachbelastung (Schritt 3). Eine AGB-Mitteilung mit Frist entfällt: es gibt noch keine echten Nutzer (Entscheidung Inhaber 17.12.2026) | **offen** |
| 9 | **Probelauf in der Sandbox** (Protokoll unten) | **offen** |
| 10 | **Einschalten** (Abschnitt 6). Ab dann gilt: jeder Beleg entschieden vor `settle_due_at`, Blind-Lesung bei 100 % | |
| 11 | **KI liest mit** (`ai_shadow = true`) nach Datenschutz-Folgenabschätzung, Auftragsverarbeitungsvertrag und `legal_gate_version = 2` | später; KI-Anbieter nicht gebaut |
| 12 | **Prüfmodus `rules`**, wenn die Tore in Abschnitt 9 erreicht sind und `legal_gate_version >= 1` | später |
| 13 | **Prüfmodus `rules_and_ai`**, wenn die KI-Tore erreicht sind | später |

**Probelauf (Schritt 9)**, Sandbox, Zeitreisen per SQL wie in
`docs/stripe-setup.md`:

1. Schalter in der Sandbox an, Kiel-Fahrt (160 €, 4 Plätze) mit drei
   Test-Mitfahrern; Checkout zeigt zwei Posten (46,00 € und 9,20 €), die
   Einwilligung zur Nachbelastung (höchstens 13,80 €) und speichert die Karte
   (auch mit Apple Pay und Google Pay prüfen: `payment_mandates.wallet`).
2. Drei Fahrten mit Belegen über 120 €, 160 € und 192 €: je Mitfahrer
   20,70 € bzw. 9,20 € bzw. 0 € zurück (Endbetrag 34,50 € bzw. 46,00 € bzw.
   55,20 €).
2a. Beleg über 210 €: der Admin muss die Nachbelastung bestätigen; nach der
   Einspruchsfrist bucht der Lauf je Mitfahrer 5,18 € nach; der Initiator
   bekommt 144,00 € und danach 3 × 4,50 €. Einmal mit der Testkarte, die eine
   Authentifizierung verlangt (`4000 0027 6000 3184`): Mail mit Zahlungslink,
   Bezahlung über `/nachzahlung/<id>`; einmal ohne Bezahlung bis zum
   Fristablauf (Strike, Vorschuss an den Initiator, offene Forderung sperrt
   neue Buchungen).
3. Spät stornierter Platz, der neu gebucht wird: der Stornierende bekommt
   seinen Anteil zurück, die Gebühr bleibt.
4. Meldung eines Mitfahrers mit Stellungnahme des Initiators.
5. Kein Beleg: Wartezeit, Bestätigung durch einen Mitfahrer, Regel nach
   5 Tagen; einmal ohne Bestätigung (Auflösung).
6. P8-Fall während der Wartezeit; Teilerstattung von Hand im Dashboard vor der
   Abrechnung.
7. Kartenrückbuchung gewonnen und verloren (Stripe-Testkarten für Disputes),
   Erstattung scheitert (Testkarte für fehlschlagende Erstattungen) und
   `manual_paid`.
8. Prüfen: Erstattungen und Transfers im Dashboard, `settlement_reconciliation`
   ohne Abweichung (Anhang B), Admin-Mails kommen an, in
   `net._http_response` nur 200er.

## 5. Vor dem Einschalten zusätzlich zu klären

Aus den Bau-Stufen offen geblieben; keiner dieser Punkte betrifft Fahrten,
solange der Schalter aus ist.

1. **Lesbarkeit von Prüfwerten:** erledigt. Der Karten-Fingerabdruck liegt in
   `payment_signals`, Bank-Fingerabdruck und Meldesperre in
   `profile_settlement_private`; beide Tabellen nur für `service_role`. Seit
   `20261213100000_account.sql` liest das Frontend `profiles` nur mit festen
   Spalten (`PROFILE_CLIENT_COLUMNS`), `select("*")` auf `profiles` scheitert
   für Nutzer mit „permission denied" (geprüft im SQL-Test).
2. **AGB-Mitteilung an alle:** entfällt (Entscheidung Inhaber 17.12.2026: noch
   keine echten Nutzer, die Beleg-Abrechnung startet als einziges Modell für
   neue Fahrten).
3. **PDF „Abrechnungsbeleg"** für Mitfahrer (`get-settlement-document`, H.5)
   ist nicht gebaut; Inhalt hängt von der Entscheidung des Steuerberaters zur
   Umsatzsteuer ab. Bis dahin enthält die Mail `settlement_result_rider` die
   Beträge, aber keinen Beleg.
4. **Wochenzahlen je Status** (K.2) schickt `cron-settlement` nicht; die
   Sammelmail zählt nur offene Fälle. Ersatz: Abfrage „Wochenzahlen" in
   Anhang B.
5. **Übungsbelege** (`review_drills`) werden bewertet, aber nicht in die
   Prüfliste gemischt; sie müssen per SQL angelegt und gezielt geöffnet werden.
   Für die KI-Tore (Abschnitt 9) reicht das, für echte Blindtests nicht.
6. **Bekannte Randfälle im Geldweg** (Geld stimmt, Anzeige oder Hinweis nicht):
   - Der nächtliche Abgleich meldet fälschlich `full_refund_sum`, wenn eine
     Rückbuchung auf einer Zahlung ohne Abrechnungs-Erstattung (`none`)
     verloren geht.
   - Eine mit einem Transfer verrechnete Forderung bleibt verbucht, wenn die
     verrechnete Zahlung später erstattet wird.
   - Wer von Hand voll erstattet wird, bekommt keine Abrechnungs-Mail.
   - `dissolveRide` (`_shared/money.ts`) setzt die Abrechnung nicht selbst auf
     `void`; alle heutigen Aufrufer tun das vorher. Neue Aufrufer müssen es
     auch.
7. **Ungeprüft ohne echtes Supabase:** `pg_cron`, `pg_net`, Storage-API und
   Sperren bei gleichzeitigen Läufen. Der Probelauf (Schritt 9) prüft das in
   echter Umgebung, gleichzeitige Läufe nur teilweise.
8. **Belegbilder:** nur JPEG; GPS „am Ziel" ist immer unbekannt; C2PA wird als
   `unsupported` gemeldet. Das macht die Prüfung nicht falsch, nur weniger
   automatisch.
9. **„Mein Konto" und Abrechnungsdaten** (beim Merge mit dem Live-Branch
   aufgefallen, betrifft nur Beleg-Fahrten):
   - *Erledigt (Review des Merges):* `account-delete` blockiert mit
     `settlement_pending`, solange eine Beleg-Fahrt des Nutzers nicht
     abgerechnet (`settled`/`void`) ist oder eine Meldung offen ist, und mit
     `refund_pending`, solange einem Mitfahrer einer Beleg-Fahrt der Puffer
     noch zusteht (`settlement_refund_status` nicht `none`, `succeeded` oder
     `manual_paid`).
   - *Erledigt:* `account-export` enthält die Abrechnungsspalten der Zahlungen
     (Puffer, Endanteil, Erstattung), `terms_acceptances`, Bestätigungen,
     eigene Meldungen, eigene Stellungnahmen, hochgeladene Belege (ohne
     Dateipfade und Bild-Hashes) und die Abrechnungen eigener Fahrten.
   - *Erledigt:* `anonymize_account` (neu in
     `20261215130000_account_settlement.sql`) leert die Freitexte in
     `receipt_objections` (eigene Meldungen, eigene Stellungnahmen) und
     maskiert Mails, die beim Löschen noch in der Queue warten
     (`log_recipient` = Platzhalter; in der Dead-Letter-Queue Empfänger und
     Inhalt ersetzt).
   - *Offen:* `profile_settlement_private`, `payment_signals` (Fingerabdrücke),
     `rider_attestations` (nur Codes und Beträge) und die `actor_id` in
     `settlement_events` bleiben nach dem Löschen. Aufbewahrungsfristen dafür
     mit dem Steuerberater klären (Schritt 1).
   - `anonymize_account` setzt `blocked_at`; der Trigger
     `profiles_blocked_settlements` eskaliert dann offene Abrechnungen des
     Initiators (`initiator_blocked`). Das ist gewollt, aber Admins sehen den
     Grund „gesperrt", nicht „gelöscht".
10. **Befangenheit bei P8-Fällen:** `resolve-dispute` lehnt auf Beleg-Fahrten
    einen Admin ab, der Initiator oder Mitfahrer der Fahrt ist (403
    `conflict_of_interest`, Eintrag `access_refused`), wie `review-receipt`
    und `settlement-correction`. Für Festpreis-Fahrten gilt das bewusst noch
    nicht (heutiges Live-Verhalten; mit nur einem Admin wäre ein Fall auf
    dessen eigener Fahrt sonst nicht mehr lösbar). Ob die Regel auch dort
    gelten soll, entscheidet der Inhaber.
11. **Abrechnungs-Mails bei Queue-Störung:** Kann `settlement_result_rider`
    oder `payout_sent_receipt` nicht in die Queue (`enqueue_email` schlägt
    fehl), bleibt die Abrechnung bis zu 6 Stunden (`MAIL_RETRY_HOURS`) in
    `executing`, und jeder `cron-payout`-Lauf versucht die Mail erneut. Danach
    wird sie ohne die Mail abgeschlossen (Fehler im Log). Erinnerungen von
    `cron-settlement` und `payout_blocked` geben ihre Marke bei einem Fehler
    frei und kommen im nächsten Lauf.

## 6. Einschalten und Ausschalten

**Einschalten** (SQL-Editor, nach Schritt 1 bis 9):

```sql
update public.settlement_config set value = 'true'::jsonb, updated_at = now()
where key = 'receipt_model_enabled';
```

Danach prüfen:

1. Nach einer Minute eine eigene Fahrt weit in der Zukunft anlegen: Die App
   verlangt die neuen AGB und die Belegpflicht-Checkbox; die Fahrt ist
   `settlement_model = 'receipt'` (Abfrage „Neue Fahrten je Modell",
   Anhang B).
2. Mit einem zweiten Konto beitreten (eigene Karte): Checkout zeigt zwei
   Posten und die AGB-Checkbox. Danach stornieren (P1 erstattet alles
   inklusive Puffer) und die Fahrt absagen.
3. Der Eintrag erscheint in der Konfig-Historie (Anhang B).

**Ausschalten:**

```sql
update public.settlement_config set value = 'false'::jsonb, updated_at = now()
where key = 'receipt_model_enabled';
```

Wirkt nur auf **neue** Fahrten (nach spätestens einer Minute wieder mit festem
Sitzpreis). Jede schon angelegte Beleg-Fahrt läuft nach ihren Regeln zu Ende:
Belege, Fristen, Prüfung, Erstattungen. Admins müssen diese Fahrten weiter
prüfen. Eine Fahrt lässt sich nicht nachträglich auf Festpreis umstellen.

**Notbremse**, wenn eine Abrechnung nicht laufen darf:

- **Eine Fahrt vor dem Start:** Admin-Entscheidung `reopen` (zurück in die
  Prüfung) oder einen P8-Fall öffnen; beides hält `cron-payout` an dieser
  Fahrt an.
- **Eine laufende Abrechnung** (`executing`) lässt sich nicht zurückdrehen.
  Ein P8-Fall pausiert die nächsten Transfers dieser Fahrt.
- **Alle Abrechnungen:** Cron `taxiteilen-payout` pausieren. Das stoppt auch
  die Auszahlungen der Festpreis-Fahrten, also nur kurz:

  ```sql
  select cron.alter_job((select jobid from cron.job where jobname = 'taxiteilen-payout'), active := false);
  -- wieder an: active := true
  ```

  `taxiteilen-settlement` weiterlaufen lassen (Fristen, Erinnerungen,
  Admin-Hinweise); pausiert ihn nur, wer auch die Regel ohne Beleg anhalten
  will.

## 7. Admin-Alltag im Prüfmodus `manual`

**Was ankommt** (an `ADMIN_ALERT_EMAIL`):

- **Sammelmail** um 8, 13 und 19 Uhr, nur wenn etwas offen ist: Anzahl je
  Status und die ältesten Fälle mit Frist.
- **Dringend**, sofort: Frist (`settle_due_at` oder Regel ohne Beleg) in
  weniger als 6 h; Meldung eines Mitfahrers; Erstattung gescheitert;
  Rückbuchung blockiert eine Erstattung; Mail an die Mitfahrer 6 h nach dem
  Beleg noch nicht raus; Abrechnung hängt seit 24 h in `executing`; Beleg
  fehlt (Wartezeit beginnt); Beleg doppelt verwendet; Beschwerde nach der
  Abrechnung; Prüfmodus auf `manual` zurückgestuft; Plattform-Guthaben reicht
  für einen Posten nicht (Vorschuss, Verzicht, Transfer ohne Quelle, von
  Stripe abgelehnt oder zurückgehalten), höchstens einmal am Tag.

**Reihenfolge in der Prüfliste:** nach Frist, die nächste zuerst. Zuerst
`escalated` und `in_review` mit Frist unter 24 h, dann der Rest. Fälle in
`no_receipt_hold` sieht der Admin, muss sie aber nicht entscheiden (P11).

**Ein Beleg in fünf Schritten:**

1. **Blind lesen:** Foto öffnen (Link gilt 15 min), Betrag, Datum, Uhrzeit,
   Taxinummer und Belegart eintragen, **bevor** die Angaben des Initiators
   sichtbar sind. Unleserlich: als unleserlich markieren.
2. **Vergleichen:** Die Prüfliste zeigt Abweichungen zwischen Blind-Lesung und
   Angabe, Zeit und Ort, Duplikat-Hinweise, Antworten der Mitfahrer und die
   Empfehlung der Regeln. Die Prüfliste entscheidet nichts.
3. **Entscheiden** (Tabelle „Admin-Entscheidungen" in `docs/policies.md`):
   meist `approve`; `adjust` nur aus objektiven Gründen; `resubmit` bei
   unleserlich, abgeschnitten oder falschem Datum; `dissolve` bei einer Fahrt,
   die nicht stattfand. Jede Entscheidung mit Grund. Bei Verdacht auf Fälschung
   das Betrugs-Label setzen und den Strike `receipt_fraud` vergeben oder
   begründen, warum nicht.
4. **Offene Meldungen** im selben Schritt als berechtigt oder unberechtigt
   markieren (Beweis-Rangfolge in P12). Wer den Betrag erhöht, startet eine
   neue 48-h-Frist für die Mitfahrer; senken startet keine.
5. **Mitfahrer anders informiert:** Kam die Mail an die Mitfahrer nicht an und
   hat der Admin sie auf anderem Weg informiert, vermerkt er das
   („informed_otherwise"); erst dann kann `settle_due_at` entstehen.

**Was die Regeln ohne Admin entscheiden** (Entscheidungen des Inhabers vom
12.12.2026, auch im Modus `manual`):

- Beleg **nur** über der Obergrenze, sonst unauffällig: `approve_capped` durch
  die Regel, ohne Blind-Lesung. Diese Fälle stehen in der Abfrage
  „Von Regeln entschieden" (Anhang B). Einmal am Tag drüberschauen und bei
  Zweifel vor `settle_due_at` mit `reopen` in die Prüfung holen. Bei
  München-Fahrten mit 4 Plätzen trifft das schon eine Fahrt nach Taxameter
  von einer Adresse außerhalb der Festpreis-Zone (etwa 106 €, Obergrenze
  105,60 €).
- Kein Beleg nach 5 Tagen Wartezeit: Abrechnung mit dem niedrigsten
  glaubwürdigen Fahrpreis (nur mit Bestätigung eines Mitfahrers, beim zweiten
  Fall in 180 Tagen 80 %), sonst Auflösung.

**Geld-Probleme:**

- **Erstattung gescheitert** (`failed`, `canceled`): Das Geld liegt wieder auf
  dem Plattform-Konto. Den Mitfahrer kontaktieren, auf anderem Weg auszahlen
  (Überweisung), dann vermerken (Betrag in Cent):

  ```sql
  select public.set_settlement_refund_status('<payment id>', 'manual_paid', null, <cent>);
  ```

  Antwort `applied` heißt erledigt. Eine Function dafür gibt es nicht.
- **Zahlung im Dashboard voll erstattet**, während die Abrechnungs-Erstattung
  noch `pending` ohne Erstattungs-ID stand: `cron-payout` sieht bei Stripe
  nach und setzt den Status auf `not_needed_refunded` (keine Abrechnungs-
  Erstattung mehr nötig). Von Hand geht das mit

  ```sql
  select public.set_settlement_refund_status('<payment id>', 'not_needed_refunded');
  ```

  War der Anteil schon an den Initiator überwiesen, trägt die Plattform ihn;
  die nächtliche Prüfung meldet `refunded_by_hand`. Nicht `canceled`
  verwenden: das löst den Hinweis „von Hand auszahlen" aus.
- **Rückbuchung blockiert** (`blocked_chargeback`): nichts tun; gewonnen geht
  es automatisch weiter, verloren ist die Zahlung erledigt.
- **Abrechnung hängt** (`executing` seit 24 h): meist fehlt das
  Auszahlungskonto des Initiators (Mail `payout_blocked` ging raus), ein
  Fall ist offen oder ein Posten wartet auf Plattform-Guthaben (Liste in
  /admin). Erstattungen an die Mitfahrer laufen trotzdem.
- **Plattform-Guthaben reicht nicht:** Was wartet, steht in /admin unter
  Belege („Wartet auf Guthaben", mit verfügbar, gebunden und frei): Vorschüsse,
  Verzichte, Transfers ohne `source_transaction`, Anteile außerhalb von Stripe
  bezahlter Nachzahlungen und einzelne Erstattungen oder Transfers, die Stripe
  mangels Guthaben abgelehnt oder zurückgehalten hat. Erstattungen und
  Transfers mit `source_transaction` werden nicht vorab geprüft (sie gehen im
  ersten Lauf nach `settle_due_at` an Stripe). Zu tun: abwarten, bis die
  Zahlungen bei Stripe verbucht sind; jeder `cron-payout`-Lauf versucht es
  erneut. Ein Datum („voraussichtlich ab") steht nur bei Posten, die Stripe
  abgelehnt hat (`stripe_balance_refused`, aus `charge_available_on` der
  Buchung). Posten mit Grund `platform_balance` haben kein Datum: sie warten
  auf freies Guthaben, wann das reicht, hängt an allen offenen Posten
  (verfügbar, gebunden und frei stehen oben in der Liste). Nichts an die eigene Bank auszahlen, das hält genau
  diese Posten auf. Eine von Stripe zurückgehaltene Erstattung schickt Stripe
  selbst, sobald das Guthaben reicht; nach 45 Tagen scheitert sie, dann gilt
  der Ablauf für eine gescheiterte Erstattung oben. Regel für Auszahlungen von
  Hand (Stripe-Auszahlungen stehen auf manuell): Nur auszahlen, wenn in /admin
  nichts wartet, und dann höchstens den freien Betrag.
  Die Antwort von `cron-payout` zählt wartende Posten in
  `settlement_refunds_waiting_balance` und `settlement_transfers_waiting_balance`
  (das frühere `waiting_for_balance` und der Guthaben-Wächter vor dem Start
  sind entfallen).

**Nach der Abrechnung** (bis 30 Tage nach `settled_at`): Überzahlung aus
später Meldung, Duplikat oder Fälschung über `settlement-correction`
erstatten. Die Plattform zahlt vor und verrechnet mit künftigen Transfers des
Initiators. Eine Teilerstattung von Hand im Stripe-Dashboard ist nicht der
Korrekturweg. Je Zahlung läuft höchstens eine Korrektur gleichzeitig. Antwortet
die Function mit 502 `correction_pending` (Antwort von Stripe fehlt), genau
dieselbe Korrektur noch einmal schicken: sie sieht zuerst bei Stripe nach und
erstattet nie doppelt. Eine zweite Korrektur über denselben Betrag am selben
Tag braucht `"repeat": true`. Die Forderung gegen den Initiator entsteht
auch über den Webhook, wenn die Antwort verloren ging. Wer selbst Initiator
oder Mitfahrer der Fahrt ist, darf weder Belege dieser Fahrt prüfen noch
Korrekturen buchen (403 `conflict_of_interest`); das macht ein zweiter Admin.

**Ziel (SLA):** Jeder Beleg ist vor `settle_due_at` entschieden; Blind-Lesung
bei 100 %. Fällig wird frühestens 48 h nach Abfahrt, eine Entscheidung am Tag
nach dem Upload reicht also fast immer.

**Täglich, 5 Minuten:** Sammelmail lesen, Prüfliste abarbeiten, Abfragen
„Von Regeln entschieden", „Erstattungen mit Handlungsbedarf" und
„Abrechnung hängt" (Anhang B). Wöchentlich: „Wochenzahlen" und
`settlement_reconciliation` ohne Abweichung.

### Nachbelastungen (Regelversion 2)

**Freigabe über der Obergrenze.** `review-receipt` verlangt bei einem Betrag
über Richtpreis + 20 % `confirm_topup: true` und `trip_matches: true`
(Checkliste „Datum, Uhrzeit, Start und Ziel auf dem Beleg passen zur Fahrt“).
Fehlt das, antwortet es `422 topup_confirmation_required` mit der Vorschau
je Buchung (`details.topups`: `payment_id`, `persons`, `amount_cents`). Über
Richtpreis × 1,5: `approve_at_limit` (bis zur Grenze verteilen, den Rest
trägt der Initiator), anpassen oder ablehnen. Regeln und KI geben nie einen
Betrag über der Obergrenze frei. Ab dem zweiten solchen Beleg eines
Initiators in 180 Tagen kommt der Hinweis `topup_initiator_pattern`.

**Ablauf.** Die Mitfahrer bekommen mit der Mitteilung des Betrags den Beleg,
ihre Nachbelastung und den frühesten Abbuchungstag. Nach der Einspruchsfrist
bucht der Abrechnungslauf zuerst die Erstattungen und Transfers aus der
Buchung, dann je Buchung die Nachbelastung off-session (Schlüssel
`topup-<id>-offsession-<n>`, höchstens 3 Versuche, Lease 5 min je
Nachbelastung). Erfolg: Transfer des Anteil-Teils an den Initiator.
Abgelehnt oder Bestätigung nötig: Status `action_required`, Mail
`topup_payment_required` mit Link `/nachzahlung/<id>` (7 Tage), Erinnerungen
`topup_reminder` nach 2 und 6 Tagen, danach `defaulted` (Strike
`topup_unpaid`, Mail `topup_defaulted_rider`, Vorschuss nach Schalter). Die
Abrechnung ist erst `settled`, wenn jede Nachbelastung für den Initiator
erledigt ist (`ride_settlements.topups_done_at`).

**Sonderfälle.**

- **Mitteilung nie verschickt** (`topup_notified_cents` leer, z. B. Mail
  fehlgeschlagen oder Betrag nach einer neuen Mitteilung geändert): keine
  Abbuchung off-session. Die Mitfahrerin bekommt `topup_payment_required` in
  der Fassung `not_notified` (erklärt den Mehrbetrag, Link zum Beleg, „noch
  nichts abgebucht"), nach Fristablauf **kein** Strike. Eine neue Mitteilung
  (`notice_generation`) setzt alte Werte zurück.
- **Gedeckelt oder erlassen:** Ist die Nachbelastung kleiner als ihr Anteil
  (Grenze aus der Mitteilung oder dem Mandat), zahlt die Plattform den Rest
  des Anteils an den Initiator aus ihrem Guthaben (`needsPlatformFunding`),
  nie über `source_transaction` der Buchung, und wartet dafür auf freies
  Guthaben (`frei = verfügbar - gebunden`, `money_waits`).
- **Kein Budget mehr für den Vorschuss:** `reserve_topup_transfer('advance')`
  vermerkt den Rest in `advance_shortfall_cents`; die Nachbelastung gilt dann
  für den Initiator als erledigt (die Forderung gegen den Mitfahrer bleibt).
  Lost Disputes zählen mit ihrem schon überwiesenen Anteil gegen das Budget.
- **Überweisungen:** Ein Fehler zählt nur als endgültig bei einer klaren
  Ablehnung (4xx). Bei Zeitüberschreitung bleibt die Reservierung `pending`;
  vor jeder neuen Überweisung sucht der Lauf bestehende Stripe-Transfers aller
  Arten der Nachbelastung. Ein neuer Versuch bekommt einen neuen Schlüssel
  (`topup-<art>-<id>-a<n>`).
- **Erstattungen** von Nachzahlungen stehen je Refund-ID in
  `settlement_topup_refunds`; `refunded_cents` ist deren Summe.
- **Gespeicherte Zahlungsart:** endet, sobald nichts mehr offen ist (bezahlt,
  erlassen, gestrichen, storniert, erstattet, Fahrt aufgelöst). Der
  Nachbelastungs-Lauf räumt übrige Mandate auf (`mandates_to_end`).
- **Erneute Abbuchung durch Admins** ist gesperrt, solange eine Rückbuchung,
  ein Streitfall oder eine Meldung zum Beleg offen ist (`charge_blocked`).

**Admin-Liste.** `admin-list-settlements` liefert im Abschnitt `topups` alle
offenen Nachbelastungen (und bezahlte mit offener Rückbuchung), sortiert nach
Frist, mit dem, was dem Initiator noch zusteht. Aktionen über
`admin-topup-action` (immer mit `expected_version`):

| Aktion | Wirkung |
|---|---|
| `resend_link` | Zahlungslink noch einmal schicken |
| `extend_deadline` (`days`) | Frist verlängern |
| `retry_off_session` | Abbuchung noch einmal versuchen (zurück auf `scheduled`) |
| `mark_paid_out_of_band` (`cents` = offener Betrag) | außerhalb von Stripe bezahlt |
| `waive` (`reason`) | erlassen; die Plattform zahlt dem Initiator den Anteil |
| `reduce_claim` (`share_cents`, `fee_cents`) | Forderung senken (z. B. nach einer Meldung), 0 = streichen |
| `cancel` | streichen, nur vor jeder Abbuchung |

Eine Korrektur nach der Abrechnung (`settlement-correction`) erstattet zuerst
aus der Nachbelastung (`correction_topup`), dann aus der Buchung; solange die
Nachbelastung offen ist, lehnt sie mit `topup_open` ab (dann `reduce_claim`
oder `waive`). Der nächtliche Abgleich prüft Nachbelastungen der letzten 7
Tage gegen Stripe (`reconcileRecentTopups`, Sicht
`settlement_topup_reconciliation`).

## 8. Aufwand (K.2, Schätzung)

Annahmen: unauffälliger Beleg 1,2 min (davon etwa 15 s Blind-Lesung),
Eskalation 6 min, kein Beleg 4 min, Meldung 8 min; zum Start 20 %
Eskalationen, 5 % ohne Beleg, 3 % mit Meldung.

| Fahrten pro Woche | `manual` (Start) | Regeln + Bestätigung durch Mitfahrer | Regeln + KI (nach den Toren) |
|---|---|---|---|
| 10 | etwa 25 min | etwa 20 min | etwa 15 min |
| 100 | etwa 4 h (etwa 35 min am Tag, 7 Tage, Entscheidung binnen 48 h) | etwa 3 h | etwa 2 h |
| 1000 | etwa 42 h (1,2 bis 1,5 Vollzeitstellen mit 7-Tage-Abdeckung) | etwa 30 h | etwa 15 bis 20 h |

Rechnung für 100 Fahrten: 75 × 1,2 + 20 × 6 + 5 × 4 + 3 × 8 = 254 min.
Die Entscheidungen des Inhabers senken das etwas: Belege nur über der
Obergrenze und Fälle ohne Beleg entscheidet die Regel.

Hebel, nach Wirkung: (1) gut kalibrierte Richtpreise (weniger Belege über der
Obergrenze), (2) Preisangaben der Zentrale beim Bestellen (`set-quote`, weniger
Plausibilitäts-Eskalationen), (3) Bestätigungen durch Mitfahrer (erlauben im
Modus `rules` die Freigabe ohne KI), (4) die automatische Deckelung. Über etwa
100 Fahrten pro Woche braucht es Schritt 12 oder 13 oder bezahlte Prüfzeit. Die
Annahmen mit der Abfrage „Wochenzahlen" (Anhang B) gegen die Wirklichkeit
prüfen.

## 9. KI-Reife (K.3): gemessen, nicht angenommen

**Daten sammeln ab Tag 1:** mindestens 300 blind gelesene Fälle (die ersten
4 Wochen 100 % blind, danach `blind_read_pct = 20` erst im Modus `rules`),
jeder mit `input_snapshot`, `fraud_label`, `ground_truth_amount_cents` und
`time_to_decision_ms`. `review-receipt` speichert diese Felder bei jeder
Entscheidung (`receipt_reviews`). Die Wahrheit (`ground_truth_amount_cents`) gibt der
Admin mit, wenn sie feststeht, zum Beispiel aus dem Taxameter-Foto eines
Mitfahrers.

**Übungen:** jeden Monat mindestens 10 Übungsbelege (`review_drills`):
veränderter Betrag, wiederverwendeter Beleg, leere gestempelte Quittung von
Hand ausgefüllt, Beleg von einem anderen Tag, Beleg einer Privatfahrt.

**Tor für `rules`** (und `legal_gate_version >= 1`):

- Genauigkeit der Admin-Blind-Lesung mindestens 99 % bei Betrag und Datum
  gegen die Wahrheit.
- Trefferquote bei Übungen mindestens 90 % für den Weg „Regeln + Bestätigung
  durch Mitfahrer" in der Schatten-Auswertung (Regeln entscheiden auf dem
  Snapshot, Vergleich mit dem Admin).
- Bestätigungsquote durch Mitfahrer gemessen; unter 30 % bringt der Modus
  wenig und bleibt aus.

**Tor für `rules_and_ai`** (und `legal_gate_version = 2`, im Modus
`ai_shadow` gemessen):

- KI-Genauigkeit mindestens 99 % bei Betrag und Datum (mindestens 300 Fälle),
  mindestens 95 % bei Taxinummer und Belegart.
- Trefferquote bei Übungen mindestens 90 %.
- Fehl-Eskalationen nicht häufiger als beim Admin.
- Zwei Admins stimmen auf einer 5-%-Stichprobe doppelt geprüfter Fälle zu
  mindestens 95 % überein.

Die Tore vierteljährlich und nach jedem Wechsel von Prompt oder Modell
(`prompt_version`, `model_version`) neu prüfen. Heute fehlt der KI-Anbieter
ganz: `extract-receipt` ruft keine KI auf und gibt jeden Fall an die
menschliche Prüfung weiter (`ai_disabled`).

## 10. Offene Fragen an Inhaber und Steuerberater

**Steuerberater (blockiert das Einschalten, N.5):**

1. Ist die Plattform umsatzsteuerpflichtig, und was muss auf dem Beleg für die
   Servicegebühr stehen (Kleinbetragsrechnung § 33 UStDV)? Gebucht wird die
   Gebühr auf den Endanteil (`final_fee_cents`), nicht auf den vorläufigen.
2. Müssen Belegfotos als Buchungsbelege aufbewahrt werden, und wie lange (bis
   zu 8 bzw. 10 Jahre nach § 147 AO)? Bis dahin technisch 180 Tage
   (`image_retention_days`), veröffentlicht wird keine Frist.
3. Ist der Fahrtanteil für die Plattform ein durchlaufender Posten?

**Inhaber:**

1. **Neubuchungs-Regel für Festpreis-Fahrten** (`fixed_resale_cap_enabled`):
   Heute kann ein spät stornierter Platz neu verkauft werden, und der Initiator
   bekommt beide Anteile. Einschalten ändert Auszahlungen an Festpreis-Fahrten
   und braucht einen Satz in den Regeln (Text liegt in `docs/policies.md`).
2. **Kiel und Oldenburg:** Richtpreise mit niedriger Sicherheit. Nach den
   ersten 20 Belegen je Richtung prüfen; Oldenburg zum Flughafen auf 130 €
   senken, falls der amtliche Tarif bestätigt wird.
3. **Abweichungen von der Spezifikation**, zu bestätigen:
   - Wer sagt, die Fahrt fand nicht statt, löst bei fehlendem Beleg die
     Auflösung aus (keine Abrechnung ohne Beleg).
   - Der Großraum-Zuschlag gilt nicht für den Betrag ohne Beleg (`fare_low`).
4. **Vorschuss bei unbezahlter Nachbelastung** (`topup_default_advance_enabled`,
   Voreinstellung an): soll die Plattform dem Initiator nach Fristablauf den
   offenen Anteil vorstrecken (höchstens die Gebühren der Fahrt), oder trägt
   er das Ausfallrisiko? Und: Strike nach Fristablauf (`topup_default_strike`)?
5. **Sie-Form in der Datenschutzerklärung:** Abschnitt 5 der bestehenden Seite
   („Ihre Rechte") bei der Gelegenheit auf du umstellen?

## Anhang A: Richtpreise je Strecke

Stand der Kalibrierung 12.12.2026 (Tarif-Recherche, Entscheidung des Inhabers
N.4: realistische Werte je Richtung, Kiel ohne 150-€-Vorgabe). Die Migration
`20261215100000` schreibt sie in `routes`, ohne vorhandene Werte zu
überschreiben; `routes.fixed_price_cents` (Festpreis, `docs/routes.md`)
bleibt unverändert. Beträge in Euro, jeweils **zum Flughafen / vom
Flughafen**. Obergrenze = Richtpreis + 10 %, abgerundet auf den Cent (Stand
Regelversion 1; neue Fahrten: Richtpreis + 20 %, verteilt wird bis zum
1,5-fachen, darüber per Nachbelastung).
„ohne Beleg" ist der Betrag der Regel P11 (ohne Großraum-Zuschlag).
`fare_high` ist der Startwert für die Plausibilitätsprüfung, bis eine
Strecke 20 echte Belege hat. (*) = `fare_high` über der Obergrenze: Belege in
dieser Höhe wurden bei Regelversion 1 gedeckelt (der Initiator trug die
Differenz); bei Regelversion 2 gibt ein Admin sie frei und der Mehrbetrag wird
per Nachbelastung auf alle Plätze verteilt.

| Strecke (Flughafen ↔ Stadt) | Schlüssel | Richtpreis | Deckel | ohne Beleg (`fare_low`) | `fare_high` | Großraum | Deckel Großraum | über Deckel (Schätzung) | Sicherheit |
|---|---|---|---|---|---|---|---|---|---|
| BER ↔ Berlin | `BER:berlin` | 70 / 65 | 77 / 71,50 | 58 / 54,60 | 75 / 70 | 6 | 83,60 / 78,10 | ~3–5 % / <5 % (ohne vorbestellte Berliner Taxis) | mittel |
| BER ↔ Potsdam | `BER:potsdam` | 115 / 105 | 126,50 / 115,50 | 95 / 89,40 | 118 / 113 | 6 | 133,10 / 122,10 | ~3–5 % (Deckel 126,50 €) / ~3–5 % | mittel |
| Bremen ↔ Bremen | `BRE:bremen` | 25 / 25 | 27,50 / 27,50 | 18,85 / 19,31 | 26 / 26 | 8,50 | 36,85 / 36,85 | ~2–4 % / ~2–4 % | hoch |
| Bremen ↔ Oldenburg | `BRE:oldenburg` | 145 / 125 | 159,50 / 137,50 | 127,05 / 118 | 150 / 136 | 8,50 | 168,85 / 146,85 | ~3 % (Deckel 159,50 €; bei amtlichem Tarif ~0 %) / ~2 % (Deckel 137,50 €) | niedrig |
| Köln/Bonn ↔ Bonn | `CGN:bonn` | 70 / 85 | 77 / 93,50 | 65,90 / 70,90 | 74 / 93 | 7,50 | 85,25 / 101,75 | ~2 % / ~7 % (ab 01.03.2027 ~10 %) | mittel |
| Köln/Bonn ↔ Köln | `CGN:koeln` | 60 / 55 | 66 / 60,50 | 53,04 / 51,88 | 61 / 60 | 6 | 72,60 / 67,10 | ~1–2 % / ~5–7 % (ab 01.03.2027 ~10 %) | hoch |
| Dresden ↔ Dresden | `DRS:dresden` | 48 / 48 | 52,80 / 52,80 | 38,87 / 33,35 | 48 / 48 | 7 | 60,50 / 60,50 | ~0 % / ~0 % | hoch |
| Dortmund ↔ Dortmund | `DTM:dortmund` | 40 / 40 | 44 / 44 | 35,96 / 34,20 | 42 / 42 | 6 | 50,60 / 50,60 | ~4 % / ~5–8 % | hoch |
| Düsseldorf ↔ Düsseldorf | `DUS:duesseldorf` | 40 / 40 | 44 / 44 | 32 / 32 | 40 / 41 | 9 | 53,90 / 53,90 | ~3 % / ~3 % | hoch |
| Düsseldorf ↔ Duisburg | `DUS:duisburg` | 65 / 80 | 71,50 / 88 | 60,65 / 70 | 70 / 85 | 9 | 81,40 / 97,90 | ~4 % / ~3 % | mittel |
| Düsseldorf ↔ Essen | `DUS:essen` | 80 / 90 | 88 / 99 | 77,65 / 83 | 87 / 97 | 9 | 97,90 / 108,90 | ~8 % / ~6 % | hoch |
| Frankfurt ↔ Darmstadt | `FRA:darmstadt` | 70 / 70 | 77 / 77 | 53,72 / 57,28 | 73 / 73 | 8 | 85,80 / 85,80 | ~2 % / ~3 % | mittel |
| Frankfurt ↔ Frankfurt | `FRA:frankfurt` | 40 / 45 | 44 / 49,50 | 30 / 30,72 | 45 (*) / 48 | 7 | 51,70 / 57,20 | ~10 % (an der Grenze) / ~5 % | mittel |
| Frankfurt ↔ Mainz | `FRA:mainz` | 70 / 90 | 77 / 99 | 62 / 65,72 | 75 / 98 | 7 | 84,70 / 106,70 | ~2 % / ~2–3 % (Deckel 99 €) | mittel |
| Frankfurt ↔ Wiesbaden | `FRA:wiesbaden` | 65 / 85 | 71,50 / 93,50 | 54 / 54 | 72 (*) / 92 | 10 | 82,50 / 104,50 | ~8 % / ~2–4 % (Deckel 93,50 €) | mittel |
| Hannover ↔ Hannover | `HAJ:hannover` | 45 / 45 | 49,50 / 49,50 | 39,40 / 39,40 | 46 / 46 | 6 | 56,10 / 56,10 | ~0–1 % / ~0–1 % | hoch |
| Hamburg ↔ Hamburg | `HAM:hamburg` | 40 / 40 | 44 / 44 | 33,46 / 32,22 | 41 / 40 | 8 | 52,80 / 52,80 | ~2 % / ~1–2 % | hoch |
| Hamburg ↔ Kiel | `HAM:kiel` | 160 / 210 | 176 / 231 | 149 / 159 | 170 / 230 | 30 | 209 / 264 | ~4 % (Deckel 176 €) / ~2–3 % (Deckel 231 €) | niedrig |
| Hamburg ↔ Lübeck | `HAM:luebeck` | 165 / 165 | 181,50 / 181,50 | 160,70 / 149,38 | 171 / 179 | 8 | 190,30 / 190,30 | ~1 % (Deckel 181,50 €) / ~3 % | mittel |
| Leipzig/Halle ↔ Halle (Saale) | `LEJ:halle-saale` | 70 / 70 | 77 / 77 | 57,60 / 57,80 | 70 / 73 | 10 | 88 / 88 | ~2–4 % inkl. Nacht (Deckel 77 €) / ~2–4 % inkl. Nacht (Deckel 77 €) | mittel |
| Leipzig/Halle ↔ Leipzig | `LEJ:leipzig` | 55 / 55 | 60,50 / 60,50 | 41,70 / 45,40 | 54 / 56 | 10 | 71,50 / 71,50 | ~3–5 % inkl. Nacht (Deckel 60,50 €) / ~1–2 % | mittel |
| München ↔ Augsburg | `MUC:augsburg` | 190 / 230 | 209 / 253 | 181,50 / 216,70 | 192 / 240 | 10 | 220 / 264 | ~3 % (Deckel 209 €) / ~1 % (Deckel 253 €) | mittel |
| München ↔ Landshut | `MUC:landshut` | 90 / 105 | 99 / 115,50 | 85,90 / 99,85 | 95 / 112 | 10 | 110 / 126,50 | ~2 % / ~2 % | mittel |
| München ↔ München | `MUC:muenchen` | 96 / 96 | 105,60 / 105,60 | 96 / 96 | 106 (*) / 106 (*) | 10 | 116,60 / 116,60 | <5 % / <5 % | hoch |
| Nürnberg ↔ Erlangen | `NUE:erlangen` | 50 / 50 | 55 / 55 | 47,12 / 47,34 | 54 / 54 | 7,50 | 63,25 / 63,25 | ~8–10 % / ~8–10 % | mittel |
| Nürnberg ↔ Nürnberg | `NUE:nuernberg` | 30 / 30 | 33 / 33 | 26 / 26,22 | 32 / 32 | 3 | 36,30 / 36,30 | ~5–8 % / ~5–8 % | hoch |
| Stuttgart ↔ Stuttgart | `STR:stuttgart` | 45 / 45 | 49,50 / 49,50 | 41,45 / 39,45 | 47 / 47 | 7 | 57,20 / 57,20 | ~3 % / ~3 % | hoch |
| Stuttgart ↔ Tübingen | `STR:tuebingen` | 105 / 90 | 115,50 / 99 | 101,12 / 87,95 | 109 / 95 | 10 | 126,50 / 110 | ~3 % / ~3 % | mittel |

**Termine** (nicht automatisch; am Stichtag per SQL nachziehen, wirkt nur auf
neue Fahrten):

| Ab | Strecke | Änderung |
|---|---|---|
| 21.12.2026 | Nürnberg ↔ Erlangen | neuer Erlanger Tarif; der eingetragene `fare_low` zum Flughafen (47,12 €) gilt erst ab dann (vorher 45,21 €) |
| 01.01.2027 | BER ↔ Berlin | vom Flughafen auf 60 € senken, aber nur, wenn die Belege überwiegend den Normaltarif der Flughafen-Taxis zeigen |
| 15.01.2027 | Dresden ↔ Dresden | neuer Festpreis 51 €: Richtpreis und `fare_high` beide Richtungen 51 €, `fare_low` 40,10 € / 34,35 €, Großraum 7,50 €; Festpreis-Sitzpreis ebenfalls prüfen |
| 01.03.2027 | Köln/Bonn ↔ Köln | neue Kölner Tarifstufe: Großraum 7 €; vom Flughafen 60 €, falls die Belege etwa 10 % über der Obergrenze zeigen |
| 01.03.2027 | Köln/Bonn ↔ Bonn | vom Flughafen auf 90 € (Kölner Tarifstufe) |
| 01.11.2027 | Stuttgart ↔ Tübingen | Kreistarif: `fare_low` zum Flughafen 104,40 €, Richtpreis 105 € prüfen |

Eine Änderung, Beispiel Dresden:

```sql
update public.routes r
set richtpreis_to_hub_cents = 5100, richtpreis_from_hub_cents = 5100,
    fare_high_to_hub_cents = 5100, fare_high_from_hub_cents = 5100,
    fare_low_to_hub_cents = 4010, fare_low_from_hub_cents = 3435,
    large_vehicle_surcharge_cents = 750
from public.hubs h, public.cities c
where r.hub_id = h.id and r.city_id = c.id and h.code = 'DRS' and c.slug = 'dresden';
```

Schon angelegte Fahrten behalten ihre eingefrorenen Werte. Nach den ersten
Wochen zeigt `route_fare_stats` (nachts neu berechnet) Median und Streuung
der echten Belege je Strecke und Richtung; ab 20 Belegen ersetzt sie die
Startwerte in der Plausibilitätsprüfung. Liegt eine Strecke deutlich über
10 % Belegen oberhalb der Obergrenze, den Richtpreis anheben.

## Anhang B: SQL-Bausteine

Alle im SQL-Editor als Admin-Datenbanknutzer. Geprüft gegen die Migrationen in
einer lokalen Postgres-Kopie (PGlite); `cron.job` dort nur als Platzhalter.

**Schalter ansehen:**

```sql
select key, value, updated_at
from public.settlement_config
where key in ('receipt_model_enabled','review_mode','legal_gate_version','ai_shadow',
              'ai_extraction_enabled','blind_read_pct','buffer_pct','terms_version_receipt',
              'image_retention_days','fixed_resale_cap_enabled')
order by key;
```

**Konfig-Historie** (wer wann was geändert hat):

```sql
select created_at, payload
from public.settlement_events
where kind = 'config'
order by id desc
limit 20;
```

**Neue Fahrten je Modell** (letzte 24 h):

```sql
select settlement_model, count(*)
from public.ride_groups
where created_at > now() - interval '1 day'
group by 1;
```

**Prüfliste nach Frist:**

```sql
select s.ride_group_id, s.status, s.escalation_reasons,
       s.declared_total_cents, s.r_cap_cents,
       s.settle_due_at, s.hold_backstop_at
from public.ride_settlements s
where s.status in ('in_review','escalated','no_receipt_hold','resubmit_requested','extracting')
order by least(s.settle_due_at, s.hold_backstop_at) nulls last;
```

**Von Regeln entschieden, noch nicht abgerechnet** (automatisch gedeckelt
oder Regel ohne Beleg):

```sql
select ride_group_id, decision, decided_by_kind, declared_total_cents,
       r_cap_cents, counted_amount_cents, settle_due_at
from public.ride_settlements
where status = 'approved' and decided_by_kind in ('rules','backstop')
order by settle_due_at;
```

**Erstattungen mit Handlungsbedarf:**

```sql
select p.id as payment_id, p.ride_group_id, p.settlement_refund_status,
       p.settlement_refund_cents, p.stripe_settlement_refund_id, p.stripe_charge_id
from public.payments p
where p.settlement_refund_status in ('failed','canceled','blocked_chargeback')
order by p.ride_group_id;
```

**Abrechnung hängt:**

```sql
select ride_group_id, execution_started_at, refunds_done_at, transfers_done_at
from public.ride_settlements
where status = 'executing' and execution_started_at < now() - interval '24 hours';
```

**Abgleich** (jede Zeile ist eine Abweichung):

```sql
select payment_id, ride_group_id, settlement_status, settlement_refund_status,
       amount_cents, final_share_cents, final_fee_cents, settlement_refund_cents, transferred_cents
from public.settlement_reconciliation
where not identity_ok
order by ride_group_id;
```

**Wochenzahlen** (Annahmen aus Abschnitt 8 prüfen):

```sql
select date_trunc('week', s.effective_departure_at at time zone 'Europe/Berlin')::date as woche,
       count(*) as fahrten,
       count(*) filter (where exists (select 1 from public.settlement_events e
                                      where e.ride_group_id = s.ride_group_id
                                        and e.kind = 'transition' and e.to_status = 'escalated')) as eskaliert,
       count(*) filter (where s.hold_started_at is not null) as ohne_beleg,
       count(*) filter (where exists (select 1 from public.receipt_objections o
                                      where o.ride_group_id = s.ride_group_id)) as mit_meldung,
       count(*) filter (where s.decided_by_kind = 'admin') as admin_entschieden,
       count(*) filter (where s.decided_by_kind in ('rules','backstop')) as regel_entschieden,
       count(*) filter (where s.status = 'void') as aufgeloest
from public.ride_settlements s
where s.effective_departure_at > now() - interval '12 weeks'
group by 1
order by 1 desc;
```

**Neubuchungs-Regel für Festpreis-Fahrten** (nur nach Entscheidung des
Inhabers, Abschnitt 10):

```sql
insert into public.settlement_config (key, value, description)
values ('fixed_resale_cap_enabled', 'true'::jsonb, 'A.6 bei Festpreis-Fahrten')
on conflict (key) do update set value = excluded.value, updated_at = now();
-- wieder aus:
update public.settlement_config set value = 'false'::jsonb, updated_at = now()
where key = 'fixed_resale_cap_enabled';
```

**Cron-Jobs:**

```sql
select jobname, schedule, active from cron.job order by jobname;
select status_code, count(*) from net._http_response group by 1;
```
