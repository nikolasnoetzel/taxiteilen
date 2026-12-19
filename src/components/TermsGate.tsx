// AGB-Zustimmung nachholen: Google-OAuth-Signups durchlaufen keine
// Registrierungsmaske mit Checkbox — wer eingeloggt ist, aber nie zugestimmt
// hat (profiles.terms_accepted_at IS NULL), bekommt dieses blockierende
// Overlay. Das Update ist per Column-Grant erlaubt (eigene Zeile,
// terms_accepted_at gehört zu den freigegebenen Spalten).
// Beleg-Abrechnung (Spec H.3): Nur wenn der globale Schalter an ist, verlangt
// das Overlay zusätzlich die aktuelle AGB-Fassung als serverseitigen Nachweis
// (terms_acceptances über accept-terms). Mit Schalter aus wie bisher.
// Die neue Fassung blockiert die App nicht: "Später" schließt den Dialog, bis
// eine Beleg-Fahrt angelegt, gebucht oder übernommen werden soll (der Server
// antwortet dann terms_update_required und requestTermsConsent öffnet ihn
// wieder). Bestehende Buchungen bleiben ohne Zustimmung nutzbar (AGB § 15 Abs. 3).
import { useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useProfile } from "@/hooks/use-profile";
import { useSettlementConfig, useTermsAccepted } from "@/hooks/use-settlement";
import { api } from "@/lib/api";
import { subscribeTermsRequest, termsRequestedAt } from "@/lib/terms-request";

const TermsGate = () => {
  const { user, signOut } = useAuth();
  const { data: profile } = useProfile();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const requestedAt = useSyncExternalStore(subscribeTermsRequest, termsRequestedAt, termsRequestedAt);

  const { data: config } = useSettlementConfig(Boolean(user));
  const receiptMode = config?.receiptModelEnabled === true;
  const { data: termsAccepted } = useTermsAccepted(config?.termsVersion, Boolean(user && receiptMode));

  const needsConsent = Boolean(user && profile && !profile.terms_accepted_at);
  const needsNewTerms = Boolean(user && receiptMode && termsAccepted === false);
  const putOff = dismissedAt !== null && requestedAt <= dismissedAt;
  if (!needsConsent && (!needsNewTerms || putOff)) return null;

  const accept = async () => {
    setBusy(true);
    if (receiptMode && config) {
      try {
        await api.acceptTerms(config.termsVersion);
      } catch (err) {
        setBusy(false);
        toast.error((err as Error).message);
        return;
      }
      setBusy(false);
      queryClient.invalidateQueries({ queryKey: ["profile", user!.id] });
      queryClient.invalidateQueries({ queryKey: ["terms-accepted"] });
      return;
    }
    const { error } = await supabase
      .from("profiles")
      .update({ terms_accepted_at: new Date().toISOString() })
      .eq("user_id", user!.id);
    setBusy(false);
    if (error) {
      toast.error("Zustimmung konnte nicht gespeichert werden. Bitte versuch es erneut.");
      return;
    }
    queryClient.invalidateQueries({ queryKey: ["profile", user!.id] });
  };

  return (
    <AlertDialog open>
      {/* Scrolls inside the viewport on small phones (320×568, landscape); the
          footer sticks to the bottom so "Akzeptieren" is always reachable. */}
      <AlertDialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto overscroll-contain rounded-2xl p-5 sm:w-full sm:rounded-lg sm:p-6">
        <AlertDialogHeader>
          <AlertDialogTitle className="font-display">
            {needsConsent ? "Fast geschafft" : "Unsere AGB haben sich geändert"}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {needsConsent
              ? "Um TaxiTeilen zu nutzen, bestätige bitte unsere "
              : "Neue Fahrten rechnen wir nach dem echten Taxibeleg ab. Deine bisherigen Buchungen kannst du auch ohne Zustimmung weiter nutzen. Für neue Fahrten lies und bestätige bitte unsere "}
            <Link to="/agb" target="_blank" className="py-2 text-primary underline">
              AGB
            </Link>{" "}
            und die{" "}
            <Link to="/datenschutz" target="_blank" className="py-2 text-primary underline">
              Datenschutzerklärung
            </Link>
            .
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="sticky bottom-0 -mx-5 -mb-5 gap-2 bg-background px-5 pb-5 pt-1 sm:static sm:m-0 sm:gap-0 sm:p-0">
          {needsConsent ? (
            <Button variant="ghost" onClick={() => signOut()} disabled={busy}>
              Abmelden
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => setDismissedAt(Date.now())} disabled={busy}>
              Später
            </Button>
          )}
          <Button onClick={accept} disabled={busy}>
            {busy ? "Wird gespeichert…" : "Akzeptieren"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default TermsGate;
