// /nachzahlung/:topupId (D2.C3, D.7): pay an open Nachzahlung on session when
// the off-session charge did not work. Linked from the payment mail, the
// reminders, "Zu erledigen" and the Abrechnung card. Client-only app page
// (noindex via DocumentHead, like every app route).
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Loader2 } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useMyTopup } from "@/hooks/use-settlement";
import { api } from "@/lib/api";
import { formatDepartureShort } from "@/lib/format";
import { formatEuro } from "@/lib/pricing";
import { formatDeadline, topupStatusLabel } from "@/lib/settlement-view";
import type { MyTopupView } from "@/integrations/supabase/types";

/** How often the page asks again after the return from Checkout (the webhook may lag). */
export const PAID_POLL_ATTEMPTS = 3;
const PAID_POLL_MS = 3_000;

function rideName(t: MyTopupView): string {
  const city = t.city_name ?? "Stadt";
  const hub = t.hub_name ?? "Flughafen";
  return t.direction === "from_hub" ? `${hub} → ${city}` : `${city} → ${hub}`;
}

const card = "rounded-2xl border border-border/70 bg-card p-5 shadow-lift sm:p-6";

export default function Nachzahlung() {
  const { topupId } = useParams<{ topupId: string }>();
  const [params] = useSearchParams();
  const location = useLocation();
  const { user, loading } = useAuth();
  const returnedPaid = params.get("bezahlt") === "1";
  const { data: topup, isLoading, isError, refetch } = useMyTopup(topupId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [polls, setPolls] = useState(0);
  const timer = useRef<number | null>(null);

  // Back from Checkout: the webhook records the payment a moment later, so ask
  // a few more times before showing the "kommt gleich" text.
  const succeeded = topup?.status === "succeeded";
  useEffect(() => {
    if (!returnedPaid || succeeded || polls >= PAID_POLL_ATTEMPTS || !topup) return;
    timer.current = window.setTimeout(() => {
      setPolls((n) => n + 1);
      void refetch();
    }, PAID_POLL_MS);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [returnedPaid, succeeded, polls, topup, refetch]);

  if (!loading && !user) {
    const back = `${location.pathname}${location.search}`;
    return <Navigate to={`/auth?redirect=${encodeURIComponent(back)}`} replace />;
  }

  const pay = async () => {
    if (!topupId) return;
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.topupCheckout(topupId);
      window.location.href = url;
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
      void refetch();
    }
  };

  let body: JSX.Element;
  if (loading || isLoading) {
    body = (
      <div className="flex justify-center py-10" role="status" aria-label="Lädt">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden />
      </div>
    );
  } else if (isError) {
    body = <p className="text-sm">Die Nachzahlung konnte gerade nicht geladen werden. Bitte lade die Seite neu.</p>;
  } else if (!topup) {
    body = (
      <p className="text-sm">
        Diese Nachzahlung gibt es nicht oder sie gehört zu einem anderen Konto. Bist du mit dem richtigen Konto angemeldet?
      </p>
    );
  } else {
    const amount = formatEuro(topup.amount_cents);
    body = (
      <div className="space-y-5">
        <div>
          <p className="text-sm text-muted-foreground">
            {rideName(topup)}
            {topup.departure_at ? ` · ${formatDepartureShort(topup.departure_at)}` : ""}
          </p>
          <div className="mt-3 flex items-baseline justify-between gap-3">
            <span className="min-w-0 font-semibold" data-testid="topup-status">{topupStatusLabel(topup.status)}</span>
            <span className="shrink-0 whitespace-nowrap font-display text-3xl font-bold" data-testid="topup-amount">
              {amount}
            </span>
          </div>
          <dl className="mt-3 space-y-1.5 text-sm text-muted-foreground">
            <div className="flex justify-between gap-3">
              <dt className="min-w-0">Dein Anteil am Mehrbetrag</dt>
              <dd className="shrink-0 whitespace-nowrap">{formatEuro(topup.share_cents)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="min-w-0">Servicegebühr auf diesen Anteil</dt>
              <dd className="shrink-0 whitespace-nowrap">{formatEuro(topup.fee_cents)}</dd>
            </div>
          </dl>
          <p className="mt-3 text-sm leading-relaxed">
            Das Taxi hat laut Beleg mehr gekostet als die Puffergrenze. Den Mehrbetrag teilen sich alle Plätze zu gleichen Teilen,
            auch der Initiator.
          </p>
        </div>

        {succeeded ? (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-600/40 bg-emerald-50 px-3 py-3 text-sm dark:bg-emerald-950/30" role="status">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>Danke, deine Nachzahlung über {amount} ist da. Du kannst wieder Fahrten buchen und anlegen.</p>
          </div>
        ) : returnedPaid ? (
          <p className="rounded-xl border border-border bg-muted/40 px-3 py-3 text-sm" role="status">
            {polls < PAID_POLL_ATTEMPTS
              ? "Danke! Wir warten auf die Bestätigung deiner Zahlung."
              : "Danke! Deine Zahlung ist unterwegs. Bis sie hier erscheint, kann es ein paar Minuten dauern. Du bekommst eine E-Mail, sobald sie da ist."}
          </p>
        ) : topup.payable ? (
          <div className="space-y-3">
            {topup.due_at && (
              <p className="text-sm font-semibold">
                {topup.status === "defaulted"
                  ? "Die Frist ist abgelaufen. Bis die Nachzahlung bezahlt ist, kannst du keine Fahrten buchen oder anlegen."
                  : `Bitte zahl bis ${formatDeadline(topup.due_at)}.`}
              </p>
            )}
            <Button size="lg" className="w-full" onClick={pay} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {amount} bezahlen
            </Button>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Du bezahlst sicher über Stripe, auch mit Apple Pay oder Google Pay. Es geht nur um diesen Betrag, wir speichern dafür
              keine weitere Zahlungsart.
            </p>
          </div>
        ) : topup.status === "scheduled" || topup.status === "processing" ? (
          <p className="text-sm" role="status">
            Wir buchen {amount} gerade von deiner hinterlegten Zahlungsart nach. Du musst nichts tun.
          </p>
        ) : topup.status === "waived" || topup.status === "canceled" ? (
          <p className="text-sm" role="status">
            Diese Nachzahlung musst du nicht zahlen.
          </p>
        ) : (
          <p className="text-sm" role="status">
            Wir prüfen diese Nachzahlung gerade. Bis wir uns melden, musst du nichts tun.
          </p>
        )}

        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}

        <Link
          to={`/fahrt/${topup.ride_group_id}#abrechnung`}
          className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
        >
          Beleg und Abrechnung ansehen
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1">
        <div className="container max-w-xl pt-5 pb-8 sm:py-8 md:py-12">
          <Link
            to="/dashboard"
            className="-mt-3 mb-1 inline-flex items-center gap-1.5 py-3 text-sm text-muted-foreground transition-colors hover:text-foreground sm:mb-3"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden /> Meine Fahrten
          </Link>
          <section className={card} aria-labelledby="topup-title">
            <h1 id="topup-title" className="mb-4 font-display text-2xl font-bold">
              Nachzahlung für deine Fahrt
            </h1>
            {body}
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
