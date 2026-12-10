# TaxiTeilen

**Ein Taxi. Geteilt ist es fair.** — Plattform zum Teilen von Flughafen-Taxis
auf festen Strecken: 13 deutsche Flughäfen, 28 Strecken in die nächstgelegenen
Städte (Festpreise in `docs/routes.md`). Live: https://taxiteilen.vercel.app

Ein **Initiator** legt eine Fahrt an, bestellt das Taxi telefonisch und zahlt
den Fahrer. **Mitfahrer** zahlen ihren festen Anteil + 15 % Servicegebühr
sofort per Stripe Checkout; das Geld liegt treuhänderisch auf dem
Plattform-Konto und wird 48 h nach der Fahrt automatisch an den Initiator
ausgezahlt (Stripe Connect Express, Separate Charges & Transfers).

## Dokumentation

| Dokument | Inhalt |
|---|---|
| [`docs/policies.md`](docs/policies.md) | Verbindliches Storno-/Auszahlungs-Regelwerk P1–P8, Gebühren-Semantik |
| [`docs/routes.md`](docs/routes.md) | Strecken, Festpreise (mit Quellen), Taxizentralen, Ausbauplan |
| [`docs/stripe-setup.md`](docs/stripe-setup.md) | Stripe-Setup, Neuaufbau-Checkliste, E2E-Testprotokoll, Live-Switch |
| [`docs/go-live.md`](docs/go-live.md) | Architektur, was erledigt ist, offene Schritte bis zum Launch |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Handoff für die nächste Session, Tech-Debt, Betriebs-Wissen |

## Stack

- **Frontend:** React 18 + Vite + TypeScript, Tailwind + shadcn/ui,
  TanStack Query, framer-motion. Design-Tokens in `src/index.css`.
- **Backend:** Supabase `bkkvhislnpgfbcnarsls` (Frankfurt) — Postgres, Auth,
  Realtime, Edge Functions, pg_cron. Schema in `supabase/migrations/`
  (v2-Rebuild + Härtung + Strecken-Seed). Secrets im Supabase Vault.
- **Payments:** Stripe — Edge Functions unter `supabase/functions/`
  (`join-ride`, `cancel-*`, `cron-payout`, `stripe-webhook`, …).
  Geld-Mathematik einmalig in `supabase/functions/_shared/pricing.ts`,
  Fristen in `_shared/policy.ts` — beide von Frontend und Backend genutzt
  und per Vitest getestet.
- **E-Mails:** pgmq-Queue + Resend (`_shared/emails.ts`), auch für
  Bestätigungs- und Passwort-Mails (`auth-signup`, `auth-recover`).
- **Hosting:** Vercel (SPA-Rewrite in `vercel.json`).

## Entwicklung

```sh
npm install
npm run dev       # http://localhost:8080
npm test          # Vitest (Pricing- & Policy-Regeln)
npm run build
```

Secrets liegen im Supabase Vault (niemals im Repo), gesetzt per
`select public.set_app_secret('NAME', 'wert');`. Webhooks:
`node scripts/stripe-bootstrap.mjs`.

## Deployment

- **Frontend:** Vercel-Projekt `taxiteilen`, baut den Branch
  `claude/taxi-talen-rebuild-rfp67x`.
- **Edge Functions:** Einzeiler-Import vom GitHub-Commit (Details in
  `docs/ROADMAP.md` → Betriebs-Wissen).
- Das alte Lovable-Projekt bleibt als v1 bestehen und synct `main`.
