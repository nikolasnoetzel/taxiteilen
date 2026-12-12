import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CreditCard, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { usePaymentHistory } from "@/hooks/use-account";
import { useRoutes } from "@/hooks/use-routes";
import { api } from "@/lib/api";
import { formatDate, formatEuro } from "@/lib/format";
import { PAYMENT_OUTCOME_LABELS, paymentEntries, type PaymentEntry } from "@/lib/konto";
import { KontoBlock, KontoSection } from "./KontoSection";

const OUTCOME_BADGE: Record<PaymentEntry["outcome"], string> = {
  paid: "bg-success text-success-foreground",
  refunded: "bg-secondary text-foreground",
  kept: "bg-muted text-muted-foreground",
  processing: "bg-accent text-accent-foreground",
};

/** dd.mm.yyyy in German time. */
const shortDate = (iso: string) =>
  new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(
    new Date(iso),
  );

/** Mein Konto → Bezahlen: own payments and the saved cards at Stripe. */
export function PaymentsSection() {
  const { data, isLoading, isError, hasNextPage, fetchNextPage, isFetchingNextPage, isFetchNextPageError } =
    usePaymentHistory();
  const { data: routes } = useRoutes();
  const entries = useMemo(
    () => paymentEntries(data?.pages.flat() ?? [], new Map((routes ?? []).map((r) => [r.id, r]))),
    [data, routes],
  );
  const [portalBusy, setPortalBusy] = useState(false);

  const openPortal = async () => {
    setPortalBusy(true);
    try {
      const { url } = await api.customerPortal();
      // Same tab: Stripe sends the person back to /konto
      window.location.href = url;
    } catch (err) {
      toast.error((err as Error).message);
      setPortalBusy(false);
    }
  };

  return (
    <KontoSection id="bezahlen" title="Bezahlen">
      <KontoBlock title="Deine Zahlungen">
        {isLoading ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Wird geladen …
          </p>
        ) : isError && !data ? (
          <p className="mt-2 text-sm text-muted-foreground">Deine Zahlungen konnten gerade nicht geladen werden.</p>
        ) : entries.length === 0 && !hasNextPage ? (
          <p className="mt-2 text-sm text-muted-foreground">Noch keine Zahlungen.</p>
        ) : (
          <>
            <ul className="mt-3 divide-y divide-border/70">
              {entries.map((p) => (
                <li key={p.paymentId}>
                  <Link
                    to={`/fahrt/${p.rideId}`}
                    className="group -mx-2 flex min-h-11 items-center gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-foreground/[0.03]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-semibold">
                        {p.from && p.to ? `${p.from} → ${p.to}` : "Fahrt"}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Fahrt am {formatDate(p.departureAt)} · bezahlt am {shortDate(p.paidAt)}
                      </p>
                      {p.refundedAt && (
                        <p className="mt-0.5 text-xs text-muted-foreground">Erstattet am {shortDate(p.refundedAt)}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-sm font-semibold tabular-nums">{formatEuro(p.amountCents)}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${OUTCOME_BADGE[p.outcome]}`}>
                        {PAYMENT_OUTCOME_LABELS[p.outcome]}
                      </span>
                    </div>
                    <ArrowRight
                      className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </Link>
                </li>
              ))}
            </ul>
            {hasNextPage && (
              <Button
                variant="outline"
                className="mt-3 w-full sm:w-auto"
                onClick={() => void fetchNextPage()}
                disabled={isFetchingNextPage}
              >
                {isFetchingNextPage && <Loader2 className="animate-spin" />}
                Mehr laden
              </Button>
            )}
            {isFetchNextPageError && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                Weitere Zahlungen konnten gerade nicht geladen werden. Bitte versuch es noch einmal.
              </p>
            )}
          </>
        )}
      </KontoBlock>

      <KontoBlock title="Gespeicherte Karten">
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Beim Bezahlen kannst du deine Karte für die nächste Fahrt speichern und auf Wunsch Firmenname und
          USt-IdNr. angeben. Karten ansehen, entfernen oder ändern kannst du bei Stripe.
        </p>
        <Button variant="outline" className="mt-3 w-full sm:w-auto" onClick={openPortal} disabled={portalBusy}>
          {portalBusy ? <Loader2 className="animate-spin" /> : <CreditCard />}
          Gespeicherte Karten verwalten
        </Button>
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          Deine vollständige Kartennummer liegt nur bei Stripe, unserem Zahlungsdienstleister. TaxiTeilen sieht und
          speichert sie nicht.
        </p>
      </KontoBlock>
    </KontoSection>
  );
}
