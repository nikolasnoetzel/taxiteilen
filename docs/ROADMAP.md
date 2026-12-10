# Roadmap & Handoff

Stand: 10.12.2026 (Session 4: Ablösung von Lovable, Live-E2E). Einstieg für
die nächste Arbeits-Session: erst `README.md`, dann `docs/policies.md`, dann
dieses Dokument, dann `docs/go-live.md`.

**Arbeits-Branch:** `claude/taxi-talen-rebuild-rfp67x` — das ist der Stand,
der auf Vercel und dem neuen Supabase-Projekt läuft. `main` wird noch von
Lovable (alte v1-Instanz) gesynct; nicht ungefragt nach `main` pushen.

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
  Storno-Regeln P1–P8 (`docs/policies.md`). Karte, Apple Pay, Google Pay;
  immer EUR.
- **Flug-Alerts:** Mitfahrer hinterlegen ihre Flugnummer; `cron-flight-status`
  meldet Verspätungen an die Gruppe (aktiv, sobald `FLIGHT_API_KEY` gesetzt
  ist).
- **Frontend:** Premium-Design, Erstellen-Wizard mit Richtung → Flughafen →
  Stadt, Suche, Fahrt-Seite mit Gruppenchat, Buchungs- und Auszahlungsstatus,
  Dashboard, `/admin` für Disputes.
- **Live-E2E (10.12.):** kompletter Geldfluss gegen das echte Backend mit
  Stripe-Sandbox grün — Details in `docs/go-live.md`, Phase 3.
- **Tests:** 29 Vitest-Tests (Preise, Fristen, Lebenszyklus-Simulation mit
  Geld-Erhaltungssatz), `tsc` sauber, Build grün, UI-Smoke
  (`node scripts/ui-smoke.mjs`).

## Offene Punkte

1. **Nikolas (Dashboards):** Vercel Production Branch + Domain, DNS bei
   Namecheap (Vercel + Resend), Stripe-Branding — siehe `docs/go-live.md`,
   Phasen 4–5. Danach setzt Claude `SITE_URL`/`EMAIL_FROM` um.
2. **Rechtstexte + AV-Verträge** (Supabase, Vercel, Resend, Stripe).
3. **Stripe live** (KYB der UG) — `docs/go-live.md`, Phase 7.
4. **Tech-Debt (bewusst vertagt):**
   - N+1-Queries in `cron-lock-rides`/`cron-payout`/`cron-reminders` batchen.
   - Payout-TOCTOU: ein Dispute genau zwischen Dispute-Check und Transfer
     pausiert nicht mehr (Fix: erneuter Check direkt vor dem Transfer).
   - Chargeback nach bereits erfolgtem Transfer: heute nur Log → manueller
     `transfers.createReversal`.
   - UI: Telefonnummern werden roh (E.164) angezeigt — hübsch formatieren.
   - UI-Status nach Storno aktualisiert sich erst nach dem nächsten Refetch
     (wenige Sekunden).
5. **Produkt-Backlog:** weitere Zubringerstädte (Ausbau-Reihenfolge in
   `docs/routes.md`), Initiator-Pfand per SetupIntent (P5), Profilseite
   (Name/Telefon, DSGVO-Löschung), Bewertungen, Ungelesen-Zähler im Chat,
   Admin-Link im Dashboard für `is_admin`-Nutzer.

## Betriebs-Wissen in Kürze

- **Geld-Regeln:** `docs/policies.md`. Code: `_shared/pricing.ts` (15 %),
  `_shared/policy.ts` (Fristen), `_shared/money.ts` (refund/transfer/
  dissolve — Geld NUR hierüber bewegen).
- **Edge Functions deployen:** Jede Function ist auf Supabase ein Einzeiler,
  der den Code aus GitHub an einem festen Commit lädt:
  `import "https://raw.githubusercontent.com/nikolasnoetzel/taxiteilen/<SHA>/supabase/functions/<name>/index.ts";`
  Nach einer Code-Änderung: pushen, dann die betroffenen Functions mit dem
  neuen SHA neu deployen (Supabase-Connector `deploy_edge_function`).
  `verify_jwt`: **an** für alle Nutzer-Functions (Fahrt erstellen,
  beitreten, stornieren, Connect, Disputes, Flug), **aus** nur für
  `stripe-webhook` (Stripe-Signatur), die fünf `cron-*`/`process-email-queue`
  (Cron-Secret) und `auth-signup`/`auth-recover` (öffentlich, gedrosselt).
  Beim Redeploy die bisherige Einstellung beibehalten.
- **Frontend deployen:** Vercel baut den Production Branch automatisch; per
  Connector geht es mit `create_deployment` (gitSource, Ref = Branch, SHA).
- **Secrets:** `select public.set_app_secret('NAME', 'wert');` im SQL-Editor.
  Wirken nach spätestens 5 Minuten.
- **Crons prüfen:** `select jobname, schedule from cron.job;` und die
  Antworten in `net._http_response` (alle 200 erwartet).
- **Admin:** `/admin` bzw. `resolve-dispute` mit `resolution:
  resolved_refund | resolved_payout | resolved_dissolve`. Admin =
  `profiles.is_admin`, nur per SQL setzbar.
- **Zeitreise für Tests:** `docs/stripe-setup.md`.
- **Lokal:** `npx vitest run` · `npx tsc --noEmit` · `npm run build` ·
  `node scripts/ui-smoke.mjs`.
