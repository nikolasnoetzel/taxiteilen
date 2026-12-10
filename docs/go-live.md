# Go-Live-Checkliste: taxi-teilen.de mit Stripe Connect

Stand: 10.12.2026. Seit dieser Session läuft TaxiTeilen **ohne Lovable** auf
eigener Infrastruktur. Legende: ✅ erledigt · **[N]** macht Nikolas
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

## Phase 1 — Backend ✅

- ✅ Alle Migrationen auf `bkkvhislnpgfbcnarsls` angewendet (v2-Schema,
  Härtung, 13 Flughäfen / 28 Strecken / 40 Taxizentralen, Mail-Drossel).
- ✅ 20 Edge Functions deployt, 5 pg_cron-Jobs laufen (E-Mail-Queue jede
  Minute, Fahrt-Fixierung alle 10 min, Auszahlung alle 15 min,
  Flugstatus alle 15 min, Erinnerungen stündlich).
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
- [N] Optional: Settings → Connect → Branding (Name „TaxiTeilen",
  Markenfarbe `#F5C518`) — erscheint im Express-Onboarding.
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

## Phase 5 — Domain umziehen [N bei Namecheap, Rest C]

Die Domain `taxi-teilen.de` liegt bei Namecheap (Nameserver
`dns1/dns2.registrar-servers.com`) und zeigt heute per A-Record auf Lovable
(`185.158.133.1`). `taxiteilen.de` ohne Bindestrich gehört nicht zu uns.

1. Namecheap → Domain List → `taxi-teilen.de` → Advanced DNS:
   - A-Record `@` → `76.76.21.21` (statt `185.158.133.1`)
   - CNAME `www` → `cname.vercel-dns.com`
   (Maßgeblich sind die Werte, die Vercel in Phase 4.3 anzeigt.)
2. **Resend-Einträge** im selben Bildschirm ergänzen:

   | Typ | Host | Wert |
   |---|---|---|
   | TXT | `resend._domainkey` | `p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDavv4Z1Nb7aNuhEr+u4tRxCjE04DXVzri+caKBFHhRFp4e3WXAKsQBQJb0OYX2Wp1rCDPvduSE5Cw3S1Cdsy3GNDjTxU5nIP+ZR/prRDMcfreuHdPOyQOrDriWn506jawI/bbOWg/JMeyVUNfINjhqEEog1csXTqzLwQbAY2n9UwIDAQAB` |
   | MX | `send` | `feedback-smtp.eu-west-1.amazonses.com` (Priorität 10) |
   | TXT | `send` | `v=spf1 include:amazonses.com ~all` |
   | CNAME | `rsend` | `send.forge.rmta.net` |

3. In Lovable die Domain aus dem alten Projekt entfernen.
4. [C] Danach: Resend-Domain verifizieren, im Vault
   `EMAIL_FROM` = `TaxiTeilen <noreply@taxi-teilen.de>` und
   `SITE_URL` = `https://taxi-teilen.de` setzen, Supabase-Auth-Redirects
   ergänzen. Bis dahin gehen Mails vom Übergangsabsender raus.

## Phase 6 — Rechtstexte [N, Einbau C]

- Impressum: Telefon/E-Mail ergänzen. Datenschutz: Platzhalter füllen und als
  Auftragsverarbeiter nennen: **Supabase** (Frankfurt), **Vercel**,
  **Resend**, **Stripe**. Mit allen vier einen AV-Vertrag (DPA) abschließen —
  jeweils im Dashboard unter Legal/Privacy anklickbar.
- AGB: Datum setzen; 15 %-Gebühr und P1–P8 sind eingearbeitet.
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
5. [N+C] Live-Testfahrt mit echter Karte und kleinem Betrag (z. B.
   Nürnberg ↔ NUE 35 € → Anteil 8,75 € + 15 % = 10,06 €): Beitritt, Storno
   mit Refund, Express-Onboarding mit echtem Bankkonto, Auszahlung prüfen.

## Phase 8 — Launch

- Festpreise einmal gegen den Markt prüfen (`docs/routes.md`), Taxizentralen
  stichprobenartig anrufen.
- Optional: Flugdaten-API (AeroDataBox über RapidAPI) für automatische
  Verspätungs-Hinweise — Key in den Vault als `FLIGHT_API_KEY`. Ohne Key
  bleibt die Flugkarte rein informativ.
- Erste echte Fahrt mit Freunden spielen.
