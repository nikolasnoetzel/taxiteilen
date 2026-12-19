# Go-Live-Checkliste: taxi-teilen.de mit Stripe Connect

Stand: 11.12.2026. TaxiTeilen läuft seit dem 10.12. **ohne Lovable** auf
eigener Infrastruktur. Was diese Runde noch auszurollen ist, steht in
`docs/ROADMAP.md` → „Ausrollen dieser Runde". Legende: ✅ erledigt · **[N]** macht Nikolas
(Dashboards, zu denen nur er Zugang hat) · **[C]** macht Claude.

## Architektur (neu)

| Baustein | Dienst | Kennung |
|---|---|---|
| Frontend | Vercel (Projekt `taxiteilen`) | https://taxiteilen.vercel.app |
| Datenbank, Auth, Realtime, Edge Functions, Crons | Supabase (Frankfurt) | `bkkvhislnpgfbcnarsls` |
| Zahlungen | Stripe Connect Express (Sandbox „Taxi Teilen sandbox") | Webhooks `we_1UlEXx…` (Plattform), `we_1UlEXy…` (Connect) |
| E-Mails | Resend | Domain `taxi-teilen.de` (DNS ausstehend) |
| Secrets | Supabase Vault, Schlüssel `taxiteilen.<NAME>` | setzen per SQL: `select public.set_app_secret('NAME', 'wert');` |

Edge Functions lesen ihre Konfiguration aus Deno-Env → Vault → Default
(`supabase/functions/_shared/config.ts`, 5 min Cache — ein neuer Key wirkt
ohne Redeploy). Bekannte Schlüssel: `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SIGNING_SECRET`, `STRIPE_CONNECT_WEBHOOK_SIGNING_SECRET`,
`RESEND_API_KEY`, `SITE_URL`, `EMAIL_FROM`, `EMAIL_REPLY_TO`,
`ALLOWED_ORIGINS`, `FLIGHT_API_KEY`, `FLIGHT_API_PROVIDER`.

Das alte Lovable-Projekt (Supabase `gabdgtrutcbozhpltxxn`) bleibt
unangetastet als v1 bestehen und hält bis zum Umzug noch die Domain.

## Phase 1 — Backend ✅ (bis auf Runde 3)

Migrationen auf `bkkvhislnpgfbcnarsls`, in Dateinamen-Reihenfolge aus
`supabase/migrations/`:

| Migration | Inhalt | Stand |
|---|---|---|
| `20260311…` bis `20260415…` | v1-Basis aus der Lovable-Zeit | ✅ 10.12. |
| `20260707100000_v2_rebuild` | v2-Schema, Basis aller CHECK-Constraints | ✅ 10.12. |
| `20260826174500_signup_metadata_in_trigger` | AGB-Zustimmung + Telefon über den Signup-Trigger | ✅ 10.12. |
| `20260826181000_profiles_column_grants` | Spaltenrechte `profiles` (kein Selbst-Admin) | ✅ 10.12. |
| `20260826182000_ride_history_visibility` | Mitfahrer sehen abgesagte/vergangene Fahrten | ✅ 10.12. |
| `20261210100000_standalone_hardening` | Standalone-Härtung (RPCs nur `service_role`, Cron-Ziel) | ✅ 10.12. |
| `20261210110000_routes_germany` | 13 Flughäfen, 28 Strecken, 40 Taxizentralen | ✅ 10.12. |
| `20261210120000_auth_email_throttle_rpc` | Mail-Drossel für Auth-Mails | ✅ 10.12. |
| `20261210130000_auth_hardening` | Auth-Härtung (Konto-Vorbelegung, Limits) | ✅ 10.12. |
| `20261210130100_flight_privacy` | Flugdaten nur für die Gruppe (`get_ride_flights`) | ✅ 11.12. (nach dem neuen Frontend) |
| `20261210140000_flight_monitoring_flag` | `flight_monitoring_enabled()` | ✅ 11.12. |
| `20261211090000_dispute_integrity` | `disputes.source`, eine offene Meldung pro Person, ein No-Show-Strike pro Fahrt, No-Show-Mail-Marker | **offen** — **vor** den neuen `stripe-webhook`/`open-dispute`/`admin-list-disputes`; nach dem Deploy von `mark-no-show` Abschnitt 3 noch einmal |

- ✅ 20 Edge Functions deployt (Stand `7356305`), 5 pg_cron-Jobs laufen
  (E-Mail-Queue jede Minute, Fahrt-Fixierung alle 10 min, Auszahlung alle
  15 min, Flugstatus alle 15 min, Erinnerungen stündlich).
- [C] Runde 3 ausrollen: Migration oben, dann 10 Functions in der
  Reihenfolge aus `docs/ROADMAP.md`, dann das Frontend.
- ✅ Vault: Stripe-Keys + beide Webhook-Secrets, Resend-Key, `SITE_URL`
  (= `https://taxiteilen.vercel.app`), `ALLOWED_ORIGINS`.
- [N] Supabase Dashboard → Authentication → Sign In / Providers →
  **„Allow new users to sign up" ausschalten.** Unsere Registrierung läuft
  über die Function `auth-signup` (Drossel, AGB-Pflicht, Schutz gegen
  Konto-Vorbelegung) und funktioniert weiter; abgeschaltet wird nur der
  direkte GoTrue-Endpunkt, über den man diese Prüfungen umgehen könnte.
  Danach testet Claude einmal eine Registrierung.
- [N] Dich selbst zum Admin machen (nur per SQL möglich, Absicht):
  `update profiles set is_admin = true where user_id = (select id from auth.users where email = 'DEINE@MAIL');`

## Phase 2 — Stripe-Sandbox ✅

- ✅ Connect aktiv, Express-Konten werden von `stripe-connect-onboarding`
  angelegt; ein echtes Express-Onboarding (inkl. hCaptcha) wurde von Nikolas
  durchlaufen und ist voll verifiziert (`payouts_enabled`, `transfers` aktiv).
- ✅ Webhooks für Plattform- und Connect-Events registriert.
- ✅ Checkout erzwingt EUR (`adaptive_pricing` aus) und bietet Karte,
  Apple Pay und Google Pay an.
- ✅ Kundenportal für „Mein Konto → Gespeicherte Karten verwalten" per
  `scripts/stripe-portal-setup.mjs` angelegt (Karten, Name, Rechnungsadresse,
  USt-IdNr.; keine Abos, keine Rechnungen), Kennung im Vault als
  `STRIPE_PORTAL_CONFIGURATION_ID`. Live getestet am 12.12.2026.
- [N] Settings → Business → **Public details**: Name „TaxiTeilen" (heute
  „Taxi Teilen sandbox"); Settings → **Branding**: Icon/Logo, Markenfarbe
  `#F5C518`, Akzent `#16130E`. Das gilt für Kundenportal, Express-Onboarding
  und Belege. Den Checkout färbt der Code selbst (`branding_settings`).
- [N] Optional: Settings → Payment methods → **SEPA-Lastschrift aus**
  (der Code pinnt `card`, das Dashboard ist die zweite Linie).

## Phase 3 — End-to-End-Test ✅ (10.12.2026, gegen das echte Backend)

Per Playwright mit zwei echten Test-Nutzern durchgespielt, alles grün:
Registrierung + Bestätigungsmail → Express-Onboarding → Fahrt Hamburg
Airport → Kiel (170 €, 4 Plätze) → Beitritt mit Testkarte (48,88 € =
42,50 € Anteil + 6,38 € Gebühr) → Flugnummer → Storno ≥ 24 h mit Refund →
erneuter Beitritt → Fahrt fixiert (T−24 h) → Auszahlung 42,50 € per Transfer
an das Express-Konto. Sechs Transaktionsmails über Resend zugestellt.
Details: `docs/stripe-setup.md` → Testprotokoll.

## Phase 4 — Vercel-Einstellungen [N, je 1 Minute]

Der Vercel-Connector darf deployen, aber keine Projekt-Einstellungen ändern —
deshalb diese drei Klicks im Dashboard (Projekt `taxiteilen`):

1. **Settings → Git → Production Branch** = `claude/taxi-talen-rebuild-rfp67x`
   (sonst baut Vercel bei jedem Push den alten v1-Stand von `main`).
   Alternative: Branch nach `main` mergen — dann aber Lovable vorher vom Repo
   trennen, sonst überschreibt es Typen/`.env`.
2. **Settings → Deployment Protection → Vercel Authentication: aus**
   (taxiteilen.vercel.app ist schon öffentlich; das betrifft nur
   Vorschau-URLs).
3. **Settings → Domains → `taxi-teilen.de` hinzufügen** (+ `www.taxi-teilen.de`
   als Redirect). Vercel zeigt danach die nötigen DNS-Einträge an.
4. **`VITE_SITE_URL` steht in `.env.production` im Repo** (kein
   Vercel-Setting nötig). Aus diesem Wert baut der Build jede Canonical-URL,
   `og:url`, `sitemap.xml`, `robots.txt` und `llms.txt`
   (`src/config/site.ts`, ohne Wert: `https://taxi-teilen.de`). Ein
   Production-Build **ohne** Wert bricht absichtlich ab
   (`scripts/prerender.mjs`), damit kein Build mit Canonicals auf
   `taxi-teilen.de` live geht, solange die Domain noch auf Lovable v1 zeigt.
   Eine Vercel-Umgebungsvariable gleichen Namens hätte Vorrang.
   - Bis Phase 5 erledigt ist: `https://taxiteilen.vercel.app` (Stand heute).
   - Ab Phase 5 (DNS zeigt auf Vercel): `https://taxi-teilen.de`, committen
     und neu deployen (der Wert wird beim Build eingesetzt, nicht zur Laufzeit).

## Phase 5 — Domain umziehen ✅ (14.12.2026)

Stand:

- **Registrierung:** `taxi-teilen.de` wurde über Lovable gekauft und bleibt
  dort registriert (Verlängerung automatisch über Lovable). Die DNS-Einträge
  pflegt man in Lovable unter **Workspace settings → Domains → taxi-teilen.de
  → Advanced → DNS records**; Nameserver bleiben
  `dns1/dns2.registrar-servers.com`. Das alte Lovable-Projekt ist von der
  Domain getrennt (Disconnect). Der Lovable-Agent hat **kein** Werkzeug für
  DNS; Änderungen nur in der Oberfläche (oder per Claude in Chrome).
  `taxiteilen.de` ohne Bindestrich gehört nicht zu uns.
- **Hauptadresse:** `https://www.taxi-teilen.de` (so von Vercel angelegt).
  `taxi-teilen.de` und `taxiteilen.vercel.app` leiten mit 308 auf denselben
  Pfad unter `www` weiter (Domains-Redirect in Vercel bzw. `vercel.json`).
- **DNS-Einträge in Lovable:**

  | Typ | Name | Wert |
  |---|---|---|
  | A | `@` | `216.150.1.1` |
  | CNAME | `www` | `0fbb3b98774b9615.vercel-dns-016.com` |
  | TXT | `resend._domainkey` | DKIM-Schlüssel von Resend |
  | MX | `send` | `feedback-smtp.eu-west-1.amazonses.com` (Priorität 10) |
  | TXT | `send` | `v=spf1 include:amazonses.com ~all` |
  | CNAME | `rsend` | `send.forge.rmta.net` |

- **Mail:** Resend-Domain `taxi-teilen.de` verifiziert; Vault
  `EMAIL_FROM` = `TaxiTeilen <noreply@taxi-teilen.de>`.
- **Vault:** `SITE_URL` = `https://www.taxi-teilen.de`; `ALLOWED_ORIGINS`
  enthält `www`, Apex und `taxiteilen.vercel.app`.
- **Code:** `.env.production` `VITE_SITE_URL=https://www.taxi-teilen.de`;
  Canonicals, Sitemap, `robots.txt` und `llms.txt` zeigen auf `www`.
- **Stripe-Kundenportal:** Rücksprung-Links auf `www` umgestellt
  (`SITE_URL=https://www.taxi-teilen.de node scripts/stripe-portal-setup.mjs`).
- **Offen [N]:** Sitemap `https://www.taxi-teilen.de/sitemap.xml` in der
  Google Search Console einreichen.

**Vercel und `main`:** Der Produktions-Branch in Vercel ist noch `main`, an
dem das alte Lovable-Projekt hängt. Am 14.12. hat ein Lovable-Commit auf
`main` deshalb für zwei Minuten den alten Stand live geschaltet (per
Rollback behoben). Seitdem überspringt der **Ignored Build Step**
(`if [ "$VERCEL_GIT_COMMIT_REF" = "main" ]; then exit 0; else exit 1; fi`)
jeden Build von `main`. Produktion wird nur bewusst ausgerollt:
`create_deployment` mit `target: production` vom Arbeits-Branch, danach
prüfen, dass die Produktions-Domains auf dem neuen Deployment liegen (sonst
`request_promote`).

## Phase 6 — Rechtstexte [N, Einbau C]

- Impressum: erledigt am 19.12.2026 mit den Daten der NMLN Verwaltung GmbH
  (wie auf den anderen Seiten des Inhabers: Leopoldstraße 20, 80802 München;
  Sitz Kiel, Amtsgericht Kiel HRB 26289 KI; Kontakt support@taxi-teilen.de,
  kein Telefon). AGB und Datenschutz nennen denselben Betreiber, die drei
  Seiten sind indexierbar. Datenschutz: am 20.12.2026 neu gefasst
  (Stand: 20. Dezember 2026, passend zu den AGB „receipt-2“ und zum Code;
  anwaltliche Prüfung steht aus, Punkt A4). Auftragsverarbeiter sind
  **Supabase** (Frankfurt), **Vercel** und **Resend**; mit allen dreien einen
  AV-Vertrag (DPA) abschließen, jeweils im Dashboard unter Legal/Privacy
  anklickbar. **Stripe** (Stripe Payments Europe, Limited, und Stripe
  Technology Europe, Limited) ist für die Zahlungsabwicklung überwiegend
  selbst Verantwortlicher; das DPA von Stripe gilt nur, soweit Stripe
  ausnahmsweise in unserem Auftrag verarbeitet. Aufsicht: BayLDA.
- AGB: Fassung „receipt-2“ (Abrechnung nach Beleg, Regelversion 2) am
  19.12.2026 in `src/pages/AGB.tsx` veröffentlicht (Stand: 19. Dezember 2026,
  § 1 bis § 17, Anlage 1 Widerrufsbelehrung, Anlage 2 Muster-Widerrufsformular);
  sie ersetzt die Festpreis-AGB vom 12.12.2026. **Die anwaltliche Prüfung steht
  aus** (Entwurf und Fragen: `docs/drafts/agb-beleg-abrechnung.md`). Offen im
  Text: Telefonnummer (§ 1 Abs. 1, § 16 Abs. 1, Anlage 1; heute nur E-Mail wie
  im Impressum) und der Hinweis zur Umsatzsteuer auf die Servicegebühr (§ 5
  Abs. 3 Buchstabe a, Steuerberater). Ändert sich der Text nach der Prüfung,
  nachdem Nutzer `receipt-2` zugestimmt haben, die Version
  (`settlement_config.terms_version_receipt`) erhöhen.
- Solange ein Platzhalter sichtbar ist, sind die drei Seiten `noindex` und
  fehlen in `sitemap.xml` und `llms.txt` (`LEGAL_PAGES` → `placeholders: true`
  in `src/content/catalog.ts`). Nach dem Füllen dort auf `false` setzen;
  `npm run check:content` schlägt fehl, wenn eine indexierbare Seite noch
  einen Platzhalter zeigt.
- Empfehlung: einmal anwaltlich gegenlesen lassen (Vermittlermodell,
  Widerruf bei Vermittlungsleistung, Einbehalt bei Spätstorno).

## Phase 7 — Stripe live schalten [N+C]

1. [N] Dashboard → „Activate payments": Daten der UG, HRB, wirtschaftlich
   Berechtigte, Bankkonto, Website `https://taxi-teilen.de` (KYB, Stunden bis
   Tage).
2. [N] Connect im **Live-Modus** einrichten (Plattform-Profil + Haftung für
   Verluste erneut bestätigen — Sandbox-Einstellungen werden nicht übernommen).
3. [N] Live-Secret-Key im Vault setzen (SQL-Editor, nicht im Chat):
   `select public.set_app_secret('STRIPE_SECRET_KEY', 'sk_live_…');`
   **Direkt danach einmalig** (nicht als Migration!) die Sandbox-Kennungen
   aller Testkonten zurücksetzen, damit niemand mit einem toten
   Sandbox-Konto Initiator wird:
   `update public.profiles set stripe_connect_account_id = null, stripe_connect_onboarding_complete = false, stripe_customer_id = null where stripe_connect_account_id is not null or stripe_customer_id is not null;`
   (Die Functions prüfen den Connect-Status zusätzlich live bei Stripe.)
4. [C] Live-Webhooks per `scripts/stripe-bootstrap.mjs` anlegen und beide
   `whsec_…` in den Vault schreiben.
   Außerdem das Kundenportal im Live-Modus anlegen
   (`scripts/stripe-portal-setup.mjs` mit dem Live-Key) und die ausgegebene
   `bpc_…`-Kennung als `STRIPE_PORTAL_CONFIGURATION_ID` in den Vault
   schreiben; Branding und Public details im Live-Modus erneut setzen.
5. [N+C] Live-Testfahrt mit echter Karte und kleinem Betrag (z. B.
   Nürnberg ↔ NUE 35 € → Anteil 8,75 € + 15 % = 10,06 €): Beitritt, Storno
   mit Refund, Express-Onboarding mit echtem Bankkonto, Auszahlung prüfen.

## Phase 8 — Launch

- Festpreise einmal gegen den Markt prüfen (`docs/routes.md`), Taxizentralen
  stichprobenartig anrufen.
- Optional: Flugdaten-API (AeroDataBox über RapidAPI) für automatische
  Verspätungs-Hinweise — Key in den Vault:
  `select public.set_app_secret('FLIGHT_API_KEY', '…');`. Nur der Vault
  zählt: `flight_monitoring_enabled()` sieht keine Function Secrets, und ohne
  Key verspricht die Fahrtseite keine Alerts (die Flugkarte bleibt rein
  informativ).
- Echter iPhone-Test vor dem Launch (Safari und Home-Bildschirm-Icon, iOS 26
  „Als Web-App öffnen"): Checkout, Onboarding und Mail-Links kommen
  eingeloggt zurück — siehe `docs/ROADMAP.md`, Offene Punkte.
- Erste echte Fahrt mit Freunden spielen.
