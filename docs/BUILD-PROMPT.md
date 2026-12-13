# Ausführungs-Prompt: TaxiTeilen — vom Code zur funktionierenden App

> Selbst geschriebener Auftrag (10.12.2026), nach dem Claude den Rest dieser
> Bau-Runde abarbeitet. Er ersetzt keine der Regeln in `docs/policies.md`,
> sondern beschreibt das Zielbild und den Weg dorthin.

## 1. Zielbild

Eine Web-App, mit der Privatleute ein Flughafen-Taxi **vorausplanen und teilen**:

- Ankunft am Flughafen → in die nächstgelegene Stadt, und umgekehrt.
- Abdeckung: **alle größeren deutschen Flughäfen** mit ihrer Stadt
  (HAM, BER, MUC, FRA, DUS, CGN, STR, HAJ, NUE, LEJ, BRE, DTM, DRS u. a.)
  plus wichtige Zubringerstädte (z. B. Kiel→HAM).
- **BlaBlaCar-Prinzip:** Niemand fährt gewerblich. Der Initiator bestellt und
  bezahlt das Taxi und bekommt von den Mitfahrern nur deren **Kostenanteil**
  erstattet — nie mehr. Die Plattform nimmt von jedem Mitfahrer **15 %
  Servicegebühr** zusätzlich zum Anteil.
- Bezahlen mit **Karte, Apple Pay, Google Pay** über Stripe Checkout; der
  Initiator erhält die Anteile über Stripe Connect Express ausgezahlt.
- **Flugverspätung:** Wer bei einer Fahrt ab Flughafen seine Flugnummer
  hinterlegt, löst bei Verspätung automatisch eine Nachricht an die Gruppe aus.
  Optional — der Kern funktioniert auch ohne Flugdaten.

## 2. Warum es bisher gescheitert ist (Befund 10.12.2026)

- Der v2-Code (Schema, 13 Edge Functions, Frontend) liegt fertig im Repo, wurde
  aber **nie ausgerollt**: Die Live-DB (Lovable Cloud) hat nur v1-Tabellen, die
  v2-Functions antworten 404, taxi-teilen.de liefert das v1-Frontend aus.
- Lovable hat Code aus GitHub gespiegelt, aber weder Migrationen angewendet
  noch die neuen Functions deployt. Ein Lovable-Cloud-Projekt lässt sich von
  außen nicht verwalten.
- Stripe war nie das eigentliche Problem: Die Sandbox ist per API voll
  erreichbar, Connect ist aktiv.

## 3. Architektur-Entscheidung

Claude übernimmt die komplette Auslieferungskette selbst, ohne Lovable:

| Teil | Wo | Wie Claude es steuert |
|---|---|---|
| Datenbank, Auth, Edge Functions, Crons | **eigenes Supabase-Projekt** (Region Frankfurt) | Supabase Management API mit einem Access Token |
| Frontend | **Vercel** (Team nikolasnoetzel-fireice) | Vercel-Connector |
| Zahlungen | **Stripe** (Sandbox, später Live) | Stripe API |
| E-Mails | **Resend** (Transaktion + Auth-SMTP) | Resend-Connector |
| Domain | taxi-teilen.de (über Lovable gekauft, DNS bei Lovable) | nach Nameserver-Umzug zu Vercel per Vercel-DNS |

Lovable-spezifische Teile werden ersetzt: Lovable-E-Mail-SDK → Resend,
Lovable-OAuth-Broker → Supabase-Auth (E-Mail/Passwort; Google optional später).

## 4. Menschliche Handgriffe (bewusst minimal)

1. **Supabase Access Token** — einmalig über das sichere Formular (nie im Chat).
2. **Nameserver von taxi-teilen.de** bei Namecheap auf `ns1.vercel-dns.com` /
   `ns2.vercel-dns.com` umstellen — danach verwaltet Claude DNS, SSL und die
   E-Mail-Domain selbst. Bis dahin läuft die App unter einer vercel.app-Adresse.
3. Optional: **Flugdaten-API-Key** (für Verspätungs-Alerts).
4. Später, für den Echtgeld-Betrieb: Stripe-Konto im Live-Modus aktivieren
   (Unternehmensdaten der UG — das kann nur der Inhaber).

## 5. Phasen und Abnahmekriterien

1. **Review** des aktuellen Stands (Code, Live-Seite, Deploy-Blocker) —
   Befundliste mit Fixes.
2. **Strecken-Ausbau**: recherchierte Festpreise und Taxizentralen für alle
   größeren deutschen Flughäfen, als Seed-Migration und in `docs/routes.md`.
3. **Ent-Lovable-isierung + Features**: Resend statt Lovable-E-Mail,
   Flugverspätungs-Alerts, Connect-Webhook für `account.updated`,
   Deploy-Skripte (Supabase, Stripe, Vercel).
4. **Stripe-Integrationstest gegen die echte Sandbox-API** (Charge, Refund,
   Transfer mit `source_transaction` auf ein Test-Connect-Konto).
5. **Deploy**: Supabase-Projekt anlegen, Migrationen, Functions, Secrets,
   Auth-Konfiguration, Stripe-Webhooks, Vercel-Frontend.
6. **Echter End-to-End-Test** per Playwright gegen die ausgerollte App:
   Registrieren → Express-Onboarding (Testdaten) → Fahrt anlegen → zweiter
   Nutzer tritt bei und zahlt mit Testkarte 4242 → Storno mit Refund →
   erneut beitreten → Auszahlung an den Initiator (Zeitreise per SQL) →
   Transfer im Stripe-Dashboard sichtbar.
7. **Adversariales Review** der Änderungen, Fixes, Doku (ROADMAP, Go-Live).

**Fertig ist es, wenn** Phase 6 grün gegen die öffentlich erreichbare App
durchläuft und jeder Schritt im Stripe-Testmodus nachvollziehbar ist.
