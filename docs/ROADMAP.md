# Roadmap & Handoff

Stand: 18.12.2026 (Session 7: demokratische Beleg-Abrechnung live in der
Stripe-Sandbox, Schalter an; Kiel ab Flughafen 170 €).
Einstieg für die nächste Arbeits-Session: erst `README.md`, dann
`docs/policies.md`, dann dieses Dokument, dann `docs/go-live.md`; für die
Beleg-Abrechnung `docs/settlement.md`.

**Arbeits-Branch:** `claude/taxi-talen-rebuild-rfp67x` — das ist der Stand,
der auf Vercel und dem neuen Supabase-Projekt läuft. `main` wird noch von
Lovable (alte v1-Instanz) gesynct; nicht ungefragt nach `main` pushen.

## 19.12.2026: Auszahlung vom verfügbaren Guthaben entkoppelt (Branch `payout-fix`, nicht ausgerollt)

Befund aus dem Live-E2E vom 18.12.2026: Erstattungen an die Mitfahrer und die
Auszahlung an den Initiator warteten beide auf verfügbares Plattform-Guthaben
(`waiting_for_balance`), zum Start also etwa 7 Tage nach der Buchung. Fix:
- Der fahrtweite Guthaben-Wächter vor `approved` → `executing` ist weg.
  Erstattungen und Transfers mit `source_transaction` gehen im ersten Lauf
  nach `settle_due_at` raus. Nur Geld aus dem Plattform-Guthaben (Transfers
  ohne Quelle, Vorschuss, Verzicht, Anteil außerhalb von Stripe bezahlter
  Nachzahlungen) wartet, je Posten, auf `frei = verfügbar - gebunden`.
- Migration `20261219100000_payout_decoupling.sql` (additiv, wiederholbar,
  schreibt keine Zeilen): fünf `payments`-Spalten
  (`charge_available_on`, `charge_available_checked_at`,
  `settlement_refund_attempt`, `settlement_refund_pending_reason`,
  `settlement_refund_checked_at`), Tabellen `money_waits` und
  `platform_funds_state`, die RPCs dazu, `get_ride_settlement_extra` mit
  `my_refund`, `payout_available_on`, `payout_transferred_cents` (und
  `settled_without_receipt` aus den E2E-Fixes), `finish_topup_transfer` setzt
  bei einem abgelehnten Vorschuss `advance_shortfall_cents` zurück.
  **Reihenfolge:** zuerst `20261218120000_e2e_fixes.sql`, dann diese
  Migration (sie baut `get_ride_settlement_extra` auf dem Stand der E2E-Fixes
  auf; andersherum fehlen die neuen Schlüssel).
- Review 19.12.2026: Ein von Stripe abgelehnter Vorschuss wird mit neuem
  Schlüssel erneut versucht und hält die Fahrt offen (vorher galt er als
  erledigt), mit einer Admin-Mail je Nachbelastung. Eine Warte-Zeile schließt
  erst, wenn der Posten wirklich bewegt ist. /admin zeigt Datum und Uhrzeit
  des Guthaben-Stands und warnt ab 30 Minuten Alter.
- Functions: alle, die `_shared` nutzen, an einem SHA; zuerst
  `stripe-webhook`, dann `cron-payout` und `cron-settlement`, dann der Rest,
  danach das Frontend. Erst nach dem laufenden Live-E2E.
- Plattform-Auszahlungen bleiben manuell. Regel: Nur auszahlen, wenn in
  /admin nichts wartet, und dann höchstens den freien Betrag.

## Handoff 18.12.2026 (demokratische Abrechnung live, Sandbox)

Ausgerollt am 18.12.2026, alles an SHA `bfb1150`:
- Migrationen `20261217100000_democratic_settlement` und
  `20261218100000_kiel_richtpreis` (pg_net-Lader, md5 geprüft, Trockenlauf).
- Alle 43 Functions (neu: `topup-checkout`, `admin-topup-action`, beide
  `verify_jwt = true`).
- Vercel-Produktion `dpl_AJNkypt4i7zvrGeRywrN26qcxiSt` auf www.taxi-teilen.de.
- Stripe-Sandbox: Plattform-Webhook um 9 Events ergänzt (`refund.*`,
  `charge.dispute.closed`, `charge.dispute.funds_reinstated`,
  `payment_intent.*`), `stripe-bootstrap.mjs --verify` grün.
- Schalter `settlement_config.receipt_model_enabled = true` (Sandbox, kein
  echtes Geld). Regelversion 2: Puffer 20 %, Nachbelastung bis 150 % des
  Richtpreises, unter 0,50 € pro Platz verzichtet.
- Richtpreis Hamburg Airport → Kiel 170 € (vorher 210 €), Gegenrichtung 160 €.

Noch offen vor echtem Geld: Admin-Konto für den Betreiber (Belege werden im
Modus `manual` von Hand geprüft), Anwalt (AGB, Preisangaben, Zustimmung zur
Nachbelastung), Steuerberater (Belege für Nachbelastung und Gebühr), Impressum,
Stripe-Live-Konto mit allen Sandbox-Einstellungen plus Support-Mail.

## Handoff 14.12.2026 (Pause bis Donnerstag)

### Live seit heute

- **Domain:** `https://www.taxi-teilen.de` (Details `docs/go-live.md`, Phase 5).
- **Beleg-Abrechnung ausgerollt, Schalter aus** (`cc1a366`):
  - 4 Migrationen (`20261215100000` bis `20261215130000`) per pg_net-Lader
    angewendet, md5 geprüft, vorher Trockenlauf.
  - Alle 41 Functions am selben SHA `cc1a366` (Einzeiler-Import),
    `verify_jwt = false` nur für Cron/Webhook/Auth und `extract-receipt`.
  - Vercel-Produktion `dpl_6Q9tcrro3Gjn1BCQAZyXEZfJJSP8` auf allen Domains.
  - Geprüft: `get_settlement_public_config()` liefert
    `receipt_model_enabled: false`; neue Crons `taxiteilen-settlement` und
    `taxiteilen-receipt-retention` laufen mit 200; alle Cron-Läufe
    `succeeded`; Seiten 200, Weiterleitungen 308, Canonical www; neue
    Functions lehnen Anfragen ohne Login mit 401 ab.
- Damit sind auch die Gedankenstriche in Mails und im Checkout-Namen live.

### Nächste Schritte (Donnerstag)

1. Ergebnis des Live-Checks mit Testkonten ansehen (Skript
   `settle-live.mjs` im Scratchpad, falls der Container noch lebt; sonst neu
   schreiben: Gast, Mitfahrer, Initiator auf www, Export enthält
   `receipt_settlement`).
2. Stripe-Branding (Sandbox) und Stripe-Schritte der Beleg-Abrechnung
   (`docs/settlement.md`, Abschnitt 4, Schritt 3), dann
   `stripe-bootstrap.mjs --verify`.
3. Vault: `ADMIN_ALERT_EMAIL`, `SUPPORT_EMAIL` (Inhaber nennt Adressen).
4. Inhaber: Sitemap in der Google Search Console einreichen; Anwalt und
   Steuerberater für die Beleg-Abrechnung.

## Handoff 12.12.2026

### Live seit heute

- **SEO/GEO-Seiten** (32 indexierbare, vorgerenderte Seiten, Sitemap,
  robots.txt, llms.txt), eine Schrift, Foto-Hero, Nacht-Story.
- **Streckenpreise** an offizielle bzw. veröffentlichte Taxipreise angepasst
  (Methode und Quellen in `docs/routes.md`).
- **Live-Audit** (34 bestätigte Befunde) behoben, CSP und Permissions-Policy
  aktiv, `npm run typecheck` prüft jetzt wirklich den App-Code.
- **Mein Konto** (`/konto`, Migration `20261213100000_account`, alle 25
  Functions auf `175e575`): Name, optionale Handynummer (Gruppe sieht sie
  24 h vor bis 6 h nach Abfahrt), E-Mail-Wechsel mit zwei Codes, Passwort,
  Abmelden überall, Zahlungsliste, Stripe-Kundenportal für gespeicherte
  Karten, Erinnerungs-Mails abschaltbar, Datenexport (JSON), Konto löschen
  (anonymisieren + sperren). Live getestet mit dem Testkonto: Nummer
  speichern/ungültig/entfernen, Export, Lösch-Prüfung (ohne Bestätigung),
  Kundenportal.

### Beleg-Abrechnung (gemergt; seit 14.12. ausgerollt, aus)

- Lokaler Branch `settlement-merge` (Worktree `/home/user/tt-merge`):
  `settlement-build` (`9ceb41e`) auf den Live-Stand (`2b16481`) gemergt.
  „Mein Konto", Live-Audit-Fixes, SEO-Seiten und Preise bleiben wie live;
  `enqueueEmail` hat eine Options-Form `{ userId, logAs, ttlMinutes, notice }`,
  jedes Mail-Label ist transaktional oder abschaltbar eingeteilt (Test
  `mail-labels.test.ts`), keine Gedankenstriche mehr in Mails und im
  Checkout-Produktnamen (`app-copy.test.ts` prüft Texte in `src` und allen
  Functions, `check:content` die gerenderten Seiten). Backup des Bau-Stands
  weiter auf `claude/settlement-wip`.
- Vor dem Einschalten zusätzlich: Konto-Löschung, Export und Anonymisierung
  kennen die Abrechnungsdaten noch nicht (`docs/settlement.md`, Abschnitt 5,
  Punkt 9).
- Bleibt per `settlement_config.receipt_model_enabled = false` aus, bis
  Anwalt und Steuerberater zugestimmt haben.
- Ausrollen nur von diesem gemergten SHA (`docs/settlement.md`, Abschnitt 4,
  Schritte 4 bis 7), nie direkt von `settlement-build`.

### Offen aus „Mein Konto"

- [N] Supabase → Auth → Providers → Email: „Secure password change"
  einschalten (zweite Linie; `account-password` verlangt das alte Passwort
  ohnehin).
- [N] Stripe Branding/Public details (siehe `docs/go-live.md` Phase 2): das
  Kundenportal zeigt noch „Taxi Teilen sandbox" in Stripe-Blau.
- [C] Nach einem E-Mail-Wechsel prüfen, ob `auth.identities` die neue Adresse
  trägt (Login mit neuer Adresse wurde noch nicht live getestet).
- [C] Mitfahrende können über die API den vollen Namen lesen (UI zeigt
  „Vorname N."). Copy ist angepasst; technisch per View lösbar.
- [C] Support-Weg, wenn jemand das alte Postfach verloren hat
  (E-Mail-Wechsel braucht beide Codes).
- [C] Gedankenstriche in `_shared/emails.ts` und im Checkout-Produktnamen:
  im Merge-Stand entfernt, live erst mit dem nächsten Functions-Deploy.

## Beleg-Abrechnung (12.12.2026): gebaut, gemergt, seit 14.12. ausgerollt, ausgeschaltet

Richtpreis je Richtung + 10 % Puffer, Abrechnung nach Taxibeleg, Prüfung
durch einen Admin (Regeln und KI vorbereitet, aber aus). Entscheidungen des
Inhabers vom 12.12.2026: Preisanzeige „Heute zahlst du …" als größte Zahl,
Beleg nur über der Obergrenze wird automatisch gedeckelt, ohne Beleg
entscheidet nach 5 Tagen eine Regel, realistische Richtpreise je Richtung für
alle 28 Strecken (Kiel 160 € / 210 €, ab Flughafen seit 18.12.2026 170 €), alles dunkel bis zur Freigabe durch
Anwalt und Steuerberater.

- **Stand:** gemergt auf `settlement-merge` (siehe Handoff oben); gebaut auf
  dem lokalen Branch `settlement-build` (eigener Worktree), Commits
  `49bd3fd` (Fundament: Migration, Rechenkern, Typen, Tests), `6b204f1`
  (Geldweg: Checkout mit Puffer, Erstattungen und Transfers, Rückbuchungen,
  Abgleich, Bootstrap), `1c368a3` (Ablauf: Beleg-Upload und Prüfung, Fristen,
  Meldungen, Korrekturen, Aufbewahrung, Mails), dazu Regeln/Rechtsentwürfe/
  Betriebshandbuch und die Frontend-Stufe. **Nicht gepusht, nicht deployt,
  keine Migration angewendet.** Mit `receipt_model_enabled = false` laufen alle
  Festpreis-Abläufe wie heute; jede bestehende Fahrt bleibt `fixed`.
- **Prüfungen beim Bau:** `tsc`, Vitest (alle `settlement-*`-Tests inkl.
  Property-Tests zum Geld-Erhaltungssatz), Build, `deno check` der
  geänderten und neuen Functions, SQL-Prüfstand mit allen Migrationen in
  PGlite. Nicht geprüft: echtes `pg_cron`/`pg_net`/Storage, gleichzeitige
  Läufe, echtes Stripe.
- **Dokumente:** Betriebshandbuch mit Freigabe-Reihenfolge, Schaltern,
  Admin-Alltag, Aufwand und KI-Toren `docs/settlement.md`; Regeln P9 bis P14
  in `docs/policies.md` (markiert „gilt erst ab Einschalten"); Entwürfe für den
  Anwalt `docs/drafts/agb-beleg-abrechnung.md` und
  `docs/drafts/datenschutz-belege.md`; Stripe-Einrichtung in
  `docs/stripe-setup.md`, „Beleg-Abrechnung".
- **Nächste Schritte (Reihenfolge in `docs/settlement.md`, Abschnitt 4):**
  1. Branch-Review, dann Anwalt (AGB, Datenschutz, Preisanzeige) und
     Steuerberater (Umsatzsteuer auf die Gebühr, Aufbewahrung der Belege).
  2. Stripe: Plattform-Auszahlungen manuell, Erstattungs-Mails aus, AGB-Link,
     Bootstrap mit `--verify`.
  3. Migrationen `20261215100000`, `20261215110000` (und die der
     Frontend-Stufe), dann `stripe-webhook`, dann alle geänderten und neuen
     Functions am selben SHA, `ADMIN_ALERT_EMAIL` und `SUPPORT_EMAIL` in den
     Vault, Frontend.
  4. Migration `20261217100000_democratic_settlement.sql` (Beleg-Modell als
     einziges Modell für neue Fahrten, Puffer 20 %, Nachbelastung) und die
     Functions `topup-checkout`, `admin-topup-action` deployen. Eine
     AGB-Mitteilung mit Frist entfällt: es gibt noch keine echten Nutzer
     (Entscheidung 17.12.2026); die neuen AGB gelten ab dem Einschalten.
  5. Probelauf in der Sandbox (auch Nachbelastung off-session und per Link,
     Apple Pay und Google Pay), dann Schalter an.
- **Vor dem Einschalten offen** (Details `docs/settlement.md`, Abschnitt 5
  und 10): PDF-Abrechnungsbeleg (nach Steuerberater); Entscheidung zur
  Neubuchungs-Regel für Festpreis-Fahrten (`fixed_resale_cap_enabled`, aus);
  KI-Anbieter (erst für spätere Stufen).

## Handoff 11.12.2026

### Was in dieser Session passiert ist

- **Mobile-first-Pass über alle Seiten** (iPhone SE 320 px und iPhone 13
  390 px, 16 Ansichten je Gerät als Gast, Initiator und Mitfahrer):
  - Vorher: Layout-Viewport 519 px statt 320 px (Seite rausgezoomt), 362 zu
    kleine Tap-Ziele, 18 Eingabefelder unter 16 px (iOS zoomt beim Tippen),
    18 Texte unter 12 px. Landing bei 320 px **10.713 px** hoch.
  - Nachher: in allen 32 Ansichten kein Überlauf, 0 zu kleine Tap-Ziele
    (≥ 40–44 px), 0 Eingabefelder unter 16 px, 0 Mini-Texte. Landing bei
    320 px **~4.850 px** (iPhone 13: 10.331 → ~4.500 px).
  - Fahrt-Seite mit gestapeltem Strecken-Kopf und fester Buchungsleiste
    (Safe Area), Landing mit Strecken nach Flughafen gruppiert, Erstellen mit
    Flughafen-Kacheln und fester Veröffentlichen-Leiste, deutsche 404,
    Web-Manifest und App-Icons.
- **Review-Runde 1** (Backend, `4b71896`): Konto-Übernahme durch
  Vorab-Registrierung geschlossen, ehrliche Drossel, `auth-recover` verrät
  keine Konten mehr, Bezahl-Wiederholung robust, Connect-Status wird live bei
  Stripe geprüft, Flugdaten nur noch für Gruppenmitglieder.
- **Review-Runde 2** (`65bd33d`, `7356305`): sichere Weiterleitungen
  (`?next=`), Auszahlungs-Links öffnen auch in Safari, ehrliche Geld- und
  Flugtexte, unbezahlte Stornos ohne Geld-Mail, Webhook-Backstop liest neu
  statt zu raten, Auszahlung nur nach der Regel `payoutBlocker`,
  Entscheidungs-Mails an Melder und Initiator.
- **Review-Runde 3** (in diesem Stand, noch nicht deployt):
  - *Transfers/Erstattungen:* Vor jeder Erstattung nach der Auszahlung wird bei
    Stripe nachgeschlagen, ob der Anteil schon beim Initiator liegt
    (`lookUpPayout`); ein vollständig zurückgebuchter Transfer zählt nicht.
    Doppelklick nach `transfer_exists_check_by_hand` schließt keinen Fall mehr
    ohne Geld. Neue Entscheidung „Rückbuchung verloren". Aufräum-Lauf in
    `cron-payout` erstattet hängengebliebenes Geld auf aufgelösten Fahrten.
    Eine abgelaufene Übernahme löst keine gerade übernommene Fahrt mehr auf.
  - *Dispute-Integrität:* Spalte `disputes.source` (automatische Fälle zählen
    nicht als Meldung des Mitfahrers), eine offene Meldung pro Person und Fahrt
    und ein No-Show-Strike pro Fahrt per Unique-Index, Meldefrist bis
    `payout_due_at`, No-Show-Mail genau einmal, nie den eigenen Platz als
    No-Show.
  - *Frontend-Reste:* Storno-Dialog entscheidet seinen Text beim Öffnen und
    beim Bestätigen nach der Uhr, Abmelden meldet Netzfehler, Admin-Texte des
    Servers werden unverändert gezeigt.
  - *Verdrahtung:* deutsche Texte für alle neuen Fehlercodes (Test
    `src/test/error-codes.test.ts` prüft künftig jeden `ApiError`-Code),
    `/admin` mit „Rückbuchung verloren" und Kennzeichnung automatischer Fälle,
    `resolve-dispute` erkennt automatische Fälle an `source` oder am Präfix.
- **Migrationen am 11.12. angewendet:** `20261210130100_flight_privacy` (nach
  dem neuen Frontend) und `20261210140000_flight_monitoring_flag`.
- **Neue Migration, noch NICHT angewendet:**
  `20261211090000_dispute_integrity.sql` — muss **vor** dem Deploy der neuen
  `stripe-webhook`/`open-dispute`/`admin-list-disputes` laufen (sie lesen bzw.
  schreiben `disputes.source`).

### Ausrollen dieser Runde (Reihenfolge)

1. Stand committen und pushen, SHA notieren (die Functions laden ihren Code
   per Einzeiler von GitHub an diesem SHA).
2. **Migration** `20261211090000_dispute_integrity.sql` anwenden. Sie ist
   idempotent und läuft gefahrlos neben dem alten Function-Code (ein Trigger
   ordnet die Fälle des alten Webhooks über den Reason-Präfix zu). Bricht sie
   mit einer Duplikat-Liste ab: HINT befolgen, dann erneut ausführen.
   Prüfen: `select source, count(*) from disputes group by 1;`
3. **`cron-payout`** deployen — vor oder zusammen mit `resolve-dispute`: Der
   alte Cron (ohne Stripe-Suche vor dem Retry) könnte eine
   `transfer_failed`-Zahlung doppelt auszahlen.
4. **`stripe-webhook`, `open-dispute`, `admin-list-disputes`** (brauchen
   Schritt 2).
5. **`resolve-dispute`, `mark-no-show`, `cancel-membership`, `cancel-ride`,
   `cron-lock-rides`, `takeover-initiator`** — `cancel-ride` und
   `cron-lock-rides` sind selbst unverändert, importieren aber das geänderte
   `_shared/money.ts`. Zusammen mit 3 und 4 sind das 10 Functions;
   `verify_jwt` wie bisher (aus nur für `stripe-webhook`, `cron-*`,
   `process-email-queue`, `auth-signup`, `auth-recover`).
6. Nach dem Deploy von `mark-no-show`: **Abschnitt 3 der Migration** (das
   `INSERT INTO public.ride_group_events … ON CONFLICT DO NOTHING`) noch einmal
   ausführen.
7. **Frontend** (Vercel) erst danach: „Rückbuchung verloren" braucht das neue
   `resolve-dispute` (das alte antwortet mit `missing_fields`).
8. Live-Check: `net._http_response` nach den nächsten Cron-Läufen nur 200er;
   die Antwort von `cron-payout` enthält `transfers_recovered`,
   `swept_refunds`, `sweep_needs_admin`; `/admin` lädt.

## Was fertig ist

- **Eigene Infrastruktur statt Lovable:** Supabase `bkkvhislnpgfbcnarsls`
  (Frankfurt), Vercel-Projekt `taxiteilen`, Resend für alle Mails
  (Auth-Mails über eigene Functions `auth-signup`/`auth-recover` +
  `/auth/confirm`), Secrets im Supabase Vault (`_shared/config.ts`).
- **Backend v2:** Schema + Härtung (alle SECURITY-DEFINER-RPCs nur für
  `service_role`), 20 Edge Functions, 5 Crons, Mail-Queue mit Drossel.
- **Netz:** 13 Flughäfen, 28 Strecken mit Festpreisen, 40 Taxizentralen
  (`docs/routes.md`).
- **Zahlungsschiene:** Stripe Checkout auf das Plattform-Konto, 15 %
  Servicegebühr, Auszahlung per Transfer an den Initiator 48 h nach Abfahrt,
  Storno-Regeln P1–P8, Meldungen, Kartenrückbuchungen und Teilerstattungen mit
  Admin-Entscheidung (`docs/policies.md`). Karte, Apple Pay, Google Pay;
  immer EUR.
- **Flug-Alerts:** Mitfahrer hinterlegen ihre Flugnummer (nur für die Gruppe
  sichtbar); `cron-flight-status` meldet Verspätungen an die Gruppe — aktiv,
  sobald `FLIGHT_API_KEY` im Vault liegt. Ohne Key verspricht die Fahrtseite
  keine Alerts (`flight_monitoring_enabled()`).
- **Frontend:** Premium-Design, mobil auf 320 px geprüft, Erstellen-Wizard
  mit Richtung → Flughafen → Stadt, Suche, Fahrt-Seite mit Gruppenchat,
  Buchungs- und Auszahlungsstatus, Dashboard, `/admin` für Fälle.
- **Live-E2E (10.12.):** kompletter Geldfluss gegen das echte Backend mit
  Stripe-Sandbox grün — Details in `docs/go-live.md`, Phase 3.
- **Tests:** 151 Vitest-Tests in 8 Dateien (Preise, Fristen, Telefon-Format,
  Weiterleitungen, Geld-Status-Texte, Fehlercodes, Lebenszyklus-Simulation mit
  Geld-Erhaltungssatz inkl. Transfer-Rückbuchung, Rückbuchung, Übernahme),
  `deno check` für alle 20 Functions, `tsc` sauber, Build grün, UI-Smoke
  (`node scripts/ui-smoke.mjs`).

## Offene Punkte

1. **Ausrollen Runde 3** (siehe oben). Danach die **Beleg-Abrechnung**
   freigeben und ausrollen (Abschnitt oben, `docs/settlement.md`).
   Unabhängig davon offen: Entscheidung des Inhabers, ob spät stornierte und
   neu verkaufte Plätze bei Festpreis-Fahrten künftig voll erstattet werden
   (heute bekommt der Initiator beide Anteile).
2. **Echter iPhone-Test** (Safari und Home-Bildschirm-Icon): Beitritt über
   Stripe Checkout, Express-Onboarding, Mail-Links (Bestätigung, Passwort,
   Fahrt-Links) — kommt man jeweils eingeloggt zurück? Besonders **iOS 26**:
   Es schlägt beim Hinzufügen zum Home-Bildschirm „Als Web-App öffnen" vor.
   Wir fordern keinen Standalone-Modus an (`display: browser`), aber wer das
   Icon als Web-App öffnet, teilt die Anmeldung nicht mit Safari — prüfen, ob
   der Rückweg aus Checkout und aus Mail-Links dann funktioniert.
3. **Flug-Key:** `select public.set_app_secret('FLIGHT_API_KEY', '…');` —
   im Vault, nicht nur als Function Secret, sonst sieht
   `flight_monitoring_enabled()` ihn nicht und die App kündigt keine Alerts an.
4. **[N] Supabase:** Authentication → „Allow new users to sign up" **aus**
   (Registrierung läuft über `auth-signup`); danach testet Claude eine
   Registrierung. Sich selbst per SQL zum Admin machen (`docs/go-live.md`).
5. ✅ **Vercel:** Ignored Build Step überspringt `main` (Lovable-Commits gehen
   nicht mehr live); Produktion nur per bewusstem Deploy vom Arbeits-Branch
   (`docs/go-live.md`, Phase 5, Abschnitt „Vercel und `main`“).
6. ✅ **Domain-Umzug** (14.12.2026): `https://www.taxi-teilen.de` live, Apex und
   `taxiteilen.vercel.app` leiten weiter, Mails von `noreply@taxi-teilen.de`.
   Offen [N]: Sitemap in der Google Search Console einreichen.
7. **Rechtstexte + AV-Verträge** (Supabase, Vercel, Resend, Stripe) — Phase 6.
8. **Stripe live** (KYB der UG) — Phase 7.
9. **Produkt-Backlog:** weitere Zubringerstädte (`docs/routes.md`),
   Initiator-Pfand per SetupIntent (P5), Profilseite (Name/Telefon,
   DSGVO-Löschung), Bewertungen, Ungelesen-Zähler im Chat, Admin-Link im
   Dashboard für `is_admin`-Nutzer, Eskalation für dauerhaft blockierte
   Auszahlungen (`payout_blocked`).

## Bekannte Grenzen (aus den Reviews, bewusst offen)

**Geld — alle geloggt, keine bekannte Lücke im Normalbetrieb:**

- *Transfer vs. Erstattung in derselben Millisekunde:* Stripe-Suche, erneutes
  Lesen und `transfers.create` sind nicht atomar. Landet eine Erstattung genau
  dazwischen, kann ein Anteil doppelt fließen (Log „payment moved on
  meanwhile"). Schließen: Claim-Status `transferring` (CHECK
  `payments_status_check` erweitern) und bewachtes Update vor dem Transfer.
- *Zwei Admins, derselbe Fall, verschiedene Entscheidungen gleichzeitig:* Das
  Geld des Verlierers ist bewegt, die Mails des Gewinners gehen raus; der
  Verlierer bekommt 409 und ein Log „check by hand". Schließen: Claim
  `resolving` auf `disputes` (Migration).
- *`cancel-ride`:* Doppelklick bei P5 löst zweimal auf und vergibt den Strike
  `late_cancel_initiator` doppelt (kein Unique-Index); der P4-Pfad
  (`initiator_needed`, eigene Mitgliedschaft) ist ungeschützt und prüft keine
  DB-Fehler. Fix: `dissolveRide` nutzen, Strike nur bei `cancelledNow`.
- *`cron-lock-rides`:* zählt `dissolved` auch, wenn nichts aufgelöst wurde
  (kosmetisch); `money.ts` schützt übernommene Fahrten schon.
- *Stripe-Idempotenz 24 h:* Eine Erstattung, die wegen laufender Rückbuchung
  abgelehnt wurde, scheitert bei Wiederholung innerhalb von 24 h erneut
  (gecachter Fehler), auch wenn die Rückbuchung inzwischen gewonnen ist; danach
  klappt sie (Aufräum-Lauf, Wiederholung).
- *`stripe-webhook`:* `charge.dispute.created` und `charge.refunded` finden die
  Zahlung nur über `stripe_charge_id`. Kommt so ein Event vor
  `checkout.session.completed` an, wird es ohne Pause quittiert (bei Karte sehr
  unwahrscheinlich; Fix: Fallback über die PaymentIntent-ID). Die Dedupe
  automatischer Fälle ist Check-then-Insert (zwei gleichzeitige Zustellungen
  öffnen höchstens zwei Fälle, das verlängert nur die Pause). Nach einer
  Admin-Rückbuchung eines Transfers mit anschließender Erstattung loggt er
  fälschlich „manual transfer reversal needed".
- *Rückbuchung nach der Auszahlung:* Transfer-Rückbuchung nur von Hand im
  Stripe-Dashboard; auf einer `completed`-Fahrt lässt `resolve-dispute` nur
  „Auszahlung freigeben" zu.
- *Blockierte Auszahlung:* Geld bleibt ohne Eskalation geparkt, bis das
  Connect-Konto repariert ist.
- *Meldung in letzter Sekunde:* Eine Meldung Millisekunden vor
  `payout_due_at` kann einen schon laufenden Transfer verpassen (`cron-payout`
  prüft vor jedem Transfer neu, das Fenster ist minimal).

**Mails und Oberfläche:**

- Wiederholt der Admin nach `update_failed` dieselbe Entscheidung, nennen die
  Entscheidungs-Mails 0 € (die Zahlungen sind schon erstattet). Das Geld stimmt.
- Für „Rückbuchung verloren" gibt es kein eigenes Mail-Template; der Initiator
  bekommt die Erstattungs-Entscheidung mit dem entfallenden Anteil.
- `src/hooks/use-rides.ts` ignoriert Lesefehler (Mitglieder, eigene Buchung,
  Zahlung, Gruppenzahlungen): Eine bezahlte Buchung kann dann als unbezahlt,
  eine Auszahlung als 0 € erscheinen. Der Server entscheidet trotzdem richtig.
- Fahrt-Seite zeigt „Problem melden" auch nach `payout_due_at` und dem
  Initiator außerhalb von `open`/`locked`; der Server lehnt sauber ab.
- `cancel-membership` kennt kein `expected`-Feld gegen Uhrzeit-Versatz am
  24-h-Cutoff (der Dialog prüft die Uhr beim Öffnen und beim Bestätigen, der
  Server entscheidet). Eine P1-Doppelanfrage verschickt keine Storno-Mail
  (bewusst, sonst doppelte Mails in anderen Fällen).
- `_shared/rides.ts`: `loadProfiles` ignoriert DB-Fehler, `loadGroup` macht aus
  jedem DB-Fehler `group_not_found`.
- Tests: Die Function-Einstiegspunkte laufen nicht in Vitest (Deno-`serve`);
  `open-dispute`, `mark-no-show` und `cancel-membership` sind nur per Review
  abgedeckt, nicht per Simulation.
- **Tech-Debt:** N+1-Queries in `cron-lock-rides`/`cron-payout`/
  `cron-reminders` batchen.

## Betriebs-Wissen in Kürze

- **Geld-Regeln:** `docs/policies.md`. Code: `_shared/pricing.ts` (15 %),
  `_shared/policy.ts` (Fristen), `_shared/money.ts` (Erstattung, Transfer,
  Auflösung, Auszahlungs-Regel — Geld NUR hierüber bewegen).
- **Edge Functions deployen:** Jede Function ist auf Supabase ein Einzeiler,
  der den Code aus GitHub an einem festen Commit lädt:
  `import "https://raw.githubusercontent.com/nikolasnoetzel/taxiteilen/<SHA>/supabase/functions/<name>/index.ts";`
  Nach einer Code-Änderung: pushen, dann die betroffenen Functions mit dem
  neuen SHA neu deployen (Supabase-Connector `deploy_edge_function`) — auch
  alle, die eine geänderte `_shared`-Datei importieren
  (`grep -l "_shared/money.ts" supabase/functions/*/index.ts`).
  `verify_jwt`: **an** für alle Nutzer-Functions (Fahrt erstellen,
  beitreten, stornieren, Connect, Disputes, Flug), **aus** nur für
  `stripe-webhook` (Stripe-Signatur), die fünf `cron-*`/`process-email-queue`
  (Cron-Secret) und `auth-signup`/`auth-recover` (öffentlich, gedrosselt).
  Beim Redeploy die bisherige Einstellung beibehalten.
- **Migrationen:** immer vor den Functions, die sie brauchen; jede neue
  Migration ist idempotent geschrieben. Stand in `docs/go-live.md`, Phase 1.
- **Frontend deployen:** Vercel baut den Production Branch automatisch; per
  Connector geht es mit `create_deployment` (gitSource, Ref = Branch, SHA).
- **Secrets:** `select public.set_app_secret('NAME', 'wert');` im SQL-Editor.
  Wirken nach spätestens 5 Minuten.
- **Crons prüfen:** `select jobname, schedule from cron.job;` und die
  Antworten in `net._http_response` (alle 200 erwartet).
- **Admin:** `/admin` bzw. `resolve-dispute` mit `resolution:
  resolved_refund | resolved_payout | resolved_dissolve |
  resolved_chargeback_lost` (letzteres nur für Kartenrückbuchungen). Bei
  `transfer_exists_check_by_hand`: Transfer im Stripe-Dashboard vollständig
  zurückbuchen und dieselbe Entscheidung wiederholen, oder „Auszahlung
  freigeben". Bei `update_failed`: dieselbe Entscheidung wiederholen. Admin =
  `profiles.is_admin`, nur per SQL setzbar.
- **Zeitreise für Tests:** `docs/stripe-setup.md`.
- **Lokal:** `npx vitest run` · `npx tsc --noEmit -p tsconfig.app.json` ·
  `npm run build` · `node scripts/ui-smoke.mjs` · `deno check` je Function
  (Deno-Binary und `deno.json` mit `nodeModulesDir: none`).
