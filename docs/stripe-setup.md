# Stripe-Setup & Testprotokoll

## Architektur in einem Satz

Mitfahrer zahlen sofort per Checkout auf das **Plattform-Konto**
(`transfer_group` = Fahrt-ID, kein `transfer_data`); 48 h nach Abfahrt
transferiert `cron-payout` jeden Anteil per `stripe.transfers.create`
(`source_transaction` = Charge) an den Express-Account des Initiators —
Stornos sind einfache Refunds, solange nicht ausgezahlt wurde.

## Einrichtung (Stand 10.12.2026: in der Sandbox komplett erledigt)

1. **Secrets in den Supabase Vault** (SQL-Editor, nie in Chat oder Git):
   ```sql
   select public.set_app_secret('STRIPE_SECRET_KEY', 'sk_test_…');
   select public.set_app_secret('STRIPE_WEBHOOK_SIGNING_SECRET', 'whsec_…');          -- Plattform-Endpoint
   select public.set_app_secret('STRIPE_CONNECT_WEBHOOK_SIGNING_SECRET', 'whsec_…');  -- Connect-Endpoint
   ```
   Die Functions lesen den Vault mit 5 min Cache (`_shared/config.ts`); ein
   neuer Key wirkt ohne Redeploy. Der alte Lovable-Name
   `STRIPE_TEST_API_KEY` wird als Fallback weiter akzeptiert.
2. **Connect aktivieren** (Dashboard → Connect): Plattform-Typ
   **Marketplace**, Konten **Express**, Land **DE**, Haftung für Verluste
   übernehmen (Voraussetzung für Separate Charges & Transfers).
   Optional Branding: Name „TaxiTeilen", Markenfarbe `#F5C518`.
3. **Zwei Webhook-Endpoints** auf
   `https://bkkvhislnpgfbcnarsls.supabase.co/functions/v1/stripe-webhook`:
   - Plattform (`we_1UlEXx…`): `checkout.session.completed`,
     `checkout.session.expired`, `charge.refunded`, `charge.dispute.created`
   - Connect (`we_1UlEXy…`, „Events on connected accounts"): `account.updated`
   Die Function prüft die Signatur gegen beide Secrets.
   `scripts/stripe-bootstrap.mjs` legt sie idempotent an (für den Live-Switch).
4. **Checkout-Parameter** (in `join-ride`): `payment_method_types: ["card"]`
   (deckt Apple Pay und Google Pay ab), `adaptive_pricing: { enabled: false }`
   (immer EUR, keine Währungsumrechnung nach IP), `transfer_group` = Fahrt-ID.
5. **Zahlungsmethoden** (Settings → Payment methods): SEPA-Lastschrift aus
   lassen (8-Wochen-Rückbuchung kollidiert mit dem Einbehalt).
6. **Express-Onboarding** zeigt Stripe ein hCaptcha — das muss ein Mensch
   lösen; Automatisierung darf das nicht umgehen. Für Tests reicht ein
   einmal durchlaufenes Testkonto.

## Neues Supabase-Projekt aufsetzen (Umzug/Neuaufbau)

1. Migrationen aus `supabase/migrations/` in Reihenfolge anwenden.
2. Edge Functions deployen (Einzeiler-Import vom gewünschten Commit, siehe
   `docs/ROADMAP.md` → Betriebs-Wissen).
3. Vault-Secrets setzen (oben) plus `RESEND_API_KEY`, `SITE_URL`,
   `ALLOWED_ORIGINS`, `EMAIL_FROM`.
4. Webhooks per Bootstrap-Script auf die neue Projekt-URL anlegen.
5. Prüfen: `select jobname, schedule from cron.job;` (5 Jobs, mit den
   Migrationen der Beleg-Abrechnung 7) und
   `select status_code, count(*) from net._http_response group by 1;`.

## End-to-End-Testprotokoll (Test-Mode)

Testkarte: `4242 4242 4242 4242`, beliebiges Zukunftsdatum, beliebiger CVC.

| # | Schritt | Erwartung |
|---|---|---|
| 1 | User A: registrieren, Dashboard → „Zahlungsempfang einrichten" (Express-Testonboarding durchklicken) | `profiles.stripe_connect_onboarding_complete = true` (via `account.updated`-Webhook) |
| 2 | User A: Fahrt erstellen (z. B. Kiel → HAM, übermorgen 06:30, 4 Plätze) | Fahrt erscheint in Suche; Sitzpreis €37,50 bei €150-Route |
| 3 | User B: beitreten, mit Testkarte zahlen | Redirect zurück, Status „bezahlt"; `payments.status='paid'`; B + A bekommen E-Mails |
| 4 | User B: sofort stornieren (≥24 h vorher) | `payments.status='refunded'`, Refund im Stripe-Dashboard sichtbar, Platz wieder frei (P1) |
| 5 | User B: erneut beitreten und zahlen; dann Fahrt-Zeit in DB auf +20 h setzen und B storniert | `cancelled_late`, `payments.status='retained'` (P2) |
| 6 | Zeit weiterstellen: `departure_at` in Vergangenheit, `payout_due_at < now()`, Gruppe `locked` | Nächster `cron-payout`-Lauf: Transfer über B's Anteil an A's Express-Account (Stripe → Connect → Transfers), Gruppe `completed`, Payout-E-Mail an A |
| 7 | Dispute-Pfad: vor Payout `open-dispute` als B | Payout pausiert; nach `resolve-dispute` (`resolved_refund`) bekommt B Geld zurück |
| 8 | Initiator-Storno ≥24 h (P4) | Gruppe `initiator_needed`, Takeover-Mail an B; B übernimmt → B's Payment refunded, B ist Initiator |
| 9 | Checkout abbrechen / 35 min warten (Session-Lifetime, siehe `policy.ts`) | Membership `expired`, Platz frei (`checkout.session.expired`) |

**Ergebnis Live-E2E 10.12.2026** (Playwright, zwei echte Test-Nutzer,
Sandbox, Fahrt Hamburg Airport → Kiel, 170 €): Schritte 1, 2, 3, 4 und 6
grün — Checkout 48,88 € (42,50 € + 6,38 € Gebühr), Refund
`re_3UlEq3…` nach Storno ≥ 24 h, Fixierung per `cron-lock-rides`, Transfer
`tr_3UlEva…` über 42,50 € an das Express-Konto mit `source_transaction`.
Schritte 5, 7, 8, 9 sind durch die Lebenszyklus-Simulation
(`src/test/lifecycle.sim.test.ts`) abgedeckt, live noch nicht gefahren.
Hinweis: Ein Profil mit `stripe_connect_onboarding_complete = false`
blockiert die Auszahlung (einmalige Mail „Auszahlung blockiert"); der Status
wird beim Öffnen von `/stripe-onboarding` oder per `account.updated`
aktualisiert, danach läuft der nächste `cron-payout` durch.

Zeitreisen für Tests (SQL-Editor):
```sql
UPDATE ride_groups SET departure_at = now() - interval '1 hour',
  payout_due_at = now() - interval '1 minute', status = 'locked' WHERE id = '<id>';
SELECT public.invoke_edge_function('cron-payout');
```

## Live-Switch (wenn alles grün ist)

1. Connect im **Live-Mode** aktivieren (Platform-Profil erneut bestätigen).
2. Live-Key in den Vault: `select public.set_app_secret('STRIPE_SECRET_KEY', 'sk_live_…');`
3. `STRIPE_SECRET_KEY=sk_live_... node scripts/stripe-bootstrap.mjs`
   → beide neuen Live-Signing-Secrets in den Vault schreiben.
4. Test-Fahrt mit echter Karte und kleinem Betrag durchspielen, Refund prüfen.

## Beleg-Abrechnung (vor dem Einschalten, K.1 Schritt 3)

Stand 17.12.2026 (mit Nachbelastung, Regelversion 2): gebaut, nicht eingerichtet. Gilt für Sandbox und live, je
einmal. Reihenfolge und alle anderen Freigaben: `docs/settlement.md`.

1. **Plattform-Auszahlungen auf manuell** (Settings → Payouts → Payout
   schedule: Manual). Vorschüsse, Verzichte, Transfers ohne
   `source_transaction` und Geld schon verbuchter Zahlungen (Erstattungen und
   Transfers auf Charges, die Stripe schon verfügbar gemacht hat) brauchen
   **verfügbares** Guthaben; bei täglicher Auszahlung wäre es weg, Stripe hielte
   Erstattungen zurück und sie scheiterten nach 45 Tagen. Abrechnungen warten
   nicht auf das Guthaben; nur Posten aus dem Plattform-Guthaben warten (Liste
   in /admin unter Belege, mit verfügbar, gebunden und frei). Die Gebühren
   zahlst du von Hand an die eigene Bank aus, nach einer Regel: Nur auszahlen,
   wenn in /admin nichts wartet, und dann höchstens den freien Betrag.
   **Vor der ersten Live-Zahlung** beim **Live**-Konto `GET /v1/balance_settings`
   lesen: `payments.payouts.schedule.interval` muss `manual` sein (Sandbox
   geprüft am 19.12.2026; `node scripts/stripe-bootstrap.mjs --verify` prüft
   das ebenfalls).
2. **Kundenmails für Erstattungen aus** (Settings → Customer emails →
   Refunds). Unsere Mail `settlement_result_rider` erklärt die Erstattung;
   eine zusätzliche Stripe-Mail mit krummem Betrag verwirrt.
3. **AGB-Link** für Checkout setzen (Settings → Public details: Terms of
   service URL), sonst kann Checkout die Pflicht-Checkbox
   „Ich akzeptiere die AGB" bei Beleg-Fahrten nicht zeigen.
4. **Webhook-Events ergänzen:** am bestehenden Plattform-Endpoint kommen
   `refund.created`, `refund.updated`, `refund.failed`,
   `charge.dispute.closed` und `charge.dispute.funds_reinstated` dazu, für
   die Nachbelastung außerdem `payment_intent.succeeded`,
   `payment_intent.payment_failed`, `payment_intent.requires_action` und
   `payment_intent.processing` (der Webhook beachtet nur PaymentIntents mit
   `metadata.kind = 'settlement_topup'`). Das
   Script ändert den Endpoint an Ort und Stelle, das Signing-Secret bleibt:
   ```bash
   STRIPE_SECRET_KEY=sk_test_… node scripts/stripe-bootstrap.mjs --dry-run   # Plan ansehen
   STRIPE_SECRET_KEY=sk_test_… node scripts/stripe-bootstrap.mjs             # anlegen oder ergänzen
   STRIPE_SECRET_KEY=sk_test_… node scripts/stripe-bootstrap.mjs --verify    # ändert nichts
   ```
   `--verify` endet mit Fehler, wenn ein Endpoint oder Event fehlt oder die
   Auszahlungen nicht auf manuell stehen. Erst wenn es grün ist, weiter.
   Den Key nur in der Shell setzen, nie in eine Datei.
5. **`stripe-webhook` vor allen anderen geänderten Functions deployen.** Er
   erkennt unsere Erstattungen am Metadaten-Typ (`settlement`, `correction`,
   bei Nachbelastungen `topup_duplicate` und `correction_topup`) und öffnet
   dafür keinen Fall.
6. **Nachbelastung (Regelversion 2).** Der Checkout einer Beleg-Fahrt setzt
   `payment_intent_data.setup_future_usage = 'off_session'` auf dem
   bestehenden Stripe-Kunden; dazu zeigt er die Einwilligung mit dem
   Höchstbetrag (Fassung `topup-1`). Apple Pay und Google Pay funktionieren
   damit weiter (die gespeicherte Zahlungsart ist eine Karte mit Wallet;
   `payment_mandates.wallet`). Die Nachbelastung ist ein eigener
   PaymentIntent mit `off_session: true`, `confirm: true`, Metadaten
   `kind = 'settlement_topup'`, `topup_id`, `ride_group_id`,
   `topup_payment_id` und Idempotency-Key `topup-<id>-offsession-<n>`. Der
   Zahlungslink ist eine Checkout-Session im Modus `payment` über genau den
   offenen Betrag (Schlüssel `topup-checkout-<id>-<n>`). Transfers der
   Nachbelastung an den Initiator tragen `metadata.kind =
   'settlement_topup_share'`, `'settlement_topup_advance'` oder
   `'settlement_topup_waive'` und zählen nie als Transfer der Buchung.
   Im Dashboard prüfen: Settings → Payment methods: Karten, Apple Pay,
   Google Pay aktiv; Radar-Regeln blockieren `off_session`-Zahlungen nicht.

Testfälle für den Probelauf (Schritt 9 in `docs/settlement.md`): die
Stripe-Testkarten für gewonnene und verlorene Disputes und für Erstattungen,
die fehlschlagen; für die Nachbelastung `4000 0027 6000 3184`
(Authentifizierung nötig: Zahlungslink), `4000 0000 0000 9995` (abgelehnt
wegen Deckung) und `4000 0000 0000 3220` (3D Secure beim Checkout).

## Offene Risiken / später

- **Kartenrückbuchung (Chargeback):** Der Webhook legt automatisch einen Fall
  an (`source = 'stripe_chargeback'`), der die Auszahlung pausiert; im
  Admin-Tool „Auszahlung freigeben" oder „Rückbuchung verloren" (Regeln in
  `docs/policies.md`). Nach der Auszahlung loggt er zusätzlich „manual
  transfer reversal needed" — die Rückbuchung des Transfers
  (`Transfers → Reverse`) bleibt Handarbeit.
- **Admin-Entscheidung trifft auf einen schon ausgezahlten Anteil**
  (`transfer_exists_check_by_hand`): Transfer im Dashboard vollständig
  zurückbuchen, dann dieselbe Entscheidung im Admin-Tool wiederholen.
- **Initiator-Pfand:** P5 bestraft aktuell nur mit Strikes. Option später:
  SetupIntent beim Erstellen, Strafgebühr bei Late-Cancel.
- **Extended Authorization** (Holds >7 Tage) wäre eine Alternative zur
  Sofort-Abbuchung, ist aber kartenabhängig und komplexer — bewusst verworfen.
