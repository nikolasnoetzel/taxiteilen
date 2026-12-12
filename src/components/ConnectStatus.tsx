import { CheckCircle2, CreditCard, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConnectPayouts } from "@/hooks/use-connect-payouts";

/**
 * Payout status (Stripe Connect) with its action: "Auszahlungen ansehen"
 * (Express dashboard) once set up, otherwise "Einrichten". Used inside a card
 * on the Dashboard and in Mein Konto → Auszahlungen; `returnPath` is where
 * the person lands after Stripe's onboarding.
 */
export function ConnectStatus({ returnPath }: { returnPath: string }) {
  const { status, loading, busy, startOnboarding, openPayouts } = useConnectPayouts(returnPath);

  if (loading) {
    return (
      <p className="flex items-center gap-2.5 text-sm text-muted-foreground">
        <Loader2 className="h-5 w-5 shrink-0 animate-spin" /> Zahlungsempfang wird geprüft …
      </p>
    );
  }

  if (status?.onboarded) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-4 sm:gap-3">
        <p className="flex items-start gap-2.5 text-sm sm:items-center">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-success" />
          <span>
            <strong>Zahlungsempfang aktiv.</strong>{" "}
            <span className="text-muted-foreground">Auszahlungen laufen automatisch auf dein Konto.</span>
          </span>
        </p>
        <Button size="sm" variant="outline" className="h-11 w-full sm:w-auto md:h-9" onClick={openPayouts} disabled={busy}>
          {busy && <Loader2 className="animate-spin" />}
          Auszahlungen ansehen
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 sm:gap-3">
      <p className="flex items-start gap-2.5 text-sm sm:items-center">
        <CreditCard className="h-5 w-5 shrink-0 text-muted-foreground" />
        <span>
          <strong>Zahlungsempfang einrichten,</strong>{" "}
          <span className="text-muted-foreground">um Fahrten anbieten zu können.</span>
        </span>
      </p>
      <Button size="sm" className="h-11 w-full sm:w-auto md:h-9" onClick={startOnboarding} disabled={busy}>
        {busy && <Loader2 className="animate-spin" />}
        Einrichten
      </Button>
    </div>
  );
}

export default ConnectStatus;
