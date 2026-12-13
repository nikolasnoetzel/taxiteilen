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

## Phase 5 — Domain umziehen [N in Lovable + Vercel, Rest C]

Die Domain `taxi-teilen.de` wurde **über Lovable gekauft**. Lovable ist
Registrar und verwaltet die DNS-Einträge (die Nameserver
`dns1/dns2.registrar-servers.com` gehören zu Lovables Registrar-Partner,
ein eigenes Namecheap-Konto gibt es nicht). Die Registrierung **bleibt bei
Lovable** (Verlängerung automatisch über Lovable, getrennt vom Abo). Heute
zeigt der A-Record auf Lovable-Hosting (`185.158.133.1`).
`taxiteilen.de` ohne Bindestrich gehört nicht zu uns.

1. [N] Im alten Lovable-Projekt: **More → Domains → ⋯ → Disconnect**
   (zweimal bestätigen). Laut Lovable-Doku trennt das nur das Projekt; die
   Registrierung bleibt im Workspace. **Nicht** „Transfer out" und nichts
   löschen.
2. [N] Lovable → **Workspace settings → Workspace domains → taxi-teilen.de →
   Advanced → DNS records**: Einträge mit Schloss verwaltet Lovable und sind
   gesperrt. Nach dem Disconnect:
   - A-Record `@` → Wert aus Vercel (meist `76.76.21.21`); ist der alte
     `@`-Eintrag (`185.158.133.1`) noch da und nicht gesperrt: über ⋯ →
     **Edit** ändern, sonst **Add record**.
   - CNAME `www` → Wert aus Vercel (meist `cname.vercel-dns.com`).
   - Ist `@` nach dem Disconnect weiter gesperrt: Lovable-Support fragen
     oder im Projekt-Chat „ändere den A-Record @ auf …" (Approval-Karte).
     Letzter Ausweg: Nameserver auf Vercel umstellen (**Advanced →
     Nameservers → Edit**), dann aber alle Einträge (auch Resend) bei Vercel
     neu anlegen; **Reset to Lovable** macht das rückgängig.
3. [N] **Resend-Einträge** im selben Bildschirm per **Add record**:

   | Typ | Host | Wert |
   |---|---|---|
   | TXT | `resend._domainkey` | `p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDavv4Z1Nb7aNuhEr+u4tRxCjE04DXVzri+caKBFHhRFp4e3WXAKsQBQJb0OYX2Wp1rCDPvduSE5Cw3S1Cdsy3GNDjTxU5nIP+ZR/prRDMcfreuHdPOyQOrDriWn506jawI/bbOWg/JMeyVUNfINjhqEEog1csXTqzLwQbAY2n9UwIDAQAB` |
   | MX | `send` | `feedback-smtp.eu-west-1.amazonses.com` (Priorität 10) |
   | TXT | `send` | `v=spf1 include:amazonses.com ~all` |
   | CNAME | `rsend` | `send.forge.rmta.net` |

4. [C] Danach: Resend-Domain verifizieren, im Vault
   `EMAIL_FROM` = `TaxiTeilen <noreply@taxi-teilen.de>` und
   `SITE_URL` = `https://taxi-teilen.de` setzen, `ALLOWED_ORIGINS` um
   `https://taxi-teilen.de` ergänzen, Supabase-Auth-Redirects
   ergänzen. Bis dahin gehen Mails vom Übergangsabsender raus.
5. [C] In `.env.production`: `VITE_SITE_URL=https://taxi-teilen.de`
   (siehe Phase 4.4), committen, dann **Redeploy**.
6. [C] Erst wenn Schritt 4 und 5 erledigt sind (sonst landen Mail-Links und
   Auth-Redirects auf einer Domain, die Supabase noch nicht kennt): in
   `vercel.json` die Weiterleitung von `taxiteilen.vercel.app` auf die
   Hauptdomain ergänzen (`www` deckt schon der Domains-Redirect aus
   Phase 4.3 ab):

   ```json
   "redirects": [
     {
       "source": "/:path*",
       "has": [{ "type": "host", "value": "taxiteilen.vercel.app" }],
       "destination": "https://taxi-teilen.de/:path*",
       "permanent": true
     }
   ]
   ```

   `permanent: true` ist bei Vercel ein 308. Vorschau-URLs
   (`taxiteilen-git-…vercel.app`) bleiben unberührt.
7. [C] Links im Stripe-Kundenportal auf die Domain umstellen (aktualisiert
   die bestehende Konfiguration, legt keine neue an):
   `SITE_URL=https://taxi-teilen.de STRIPE_SECRET_KEY=sk_test_… node scripts/stripe-portal-setup.mjs`
8. [C] Prüfen, dass Canonical und Domain zusammenpassen:

   ```bash
   for p in / /flughafen/hamburg/kiel /flughafen/muenchen; do
     curl -sI "https://taxi-teilen.de$p" | head -1
     curl -s "https://taxi-teilen.de$p" | grep -o '<link rel="canonical" href="[^"]*"'
   done
   curl -sI https://taxi-teilen.de/sitemap.xml | head -1   # 200, application/xml
   curl -sI https://taxi-teilen.de/robots.txt | head -1    # 200, text/plain
   curl -s https://taxi-teilen.de/robots.txt | grep Sitemap
   curl -sI https://taxiteilen.vercel.app/faq | grep -i -E '^(HTTP|location)'   # 308 → https://taxi-teilen.de/faq
   ```

   Jede Canonical-URL muss mit `https://taxi-teilen.de/` beginnen und selbst
   mit 200 antworten (keine Weiterleitung). Danach Sitemap in der Google
   Search Console einreichen.

## Phase 6 — Rechtstexte [N, Einbau C]

- Impressum: ladungsfähige Anschrift und Telefon ergänzen (Platzhalter
  `[STRASSE]`, `[PLZ]`, `[STADT]`, `[TELEFON]` in `src/pages/Impressum.tsx`),
  E-Mail bestätigen. Datenschutz: Platzhalter füllen und als
  Auftragsverarbeiter nennen: **Supabase** (Frankfurt), **Vercel**,
  **Resend**, **Stripe**. Mit allen vier einen AV-Vertrag (DPA) abschließen —
  jeweils im Dashboard unter Legal/Privacy anklickbar.
- AGB: Datum setzen, `[BETREIBER]` füllen; 15 %-Gebühr und P1–P8 sind
  eingearbeitet.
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
