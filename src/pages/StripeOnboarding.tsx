import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, Landmark, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { api, ONBOARDING_NEXT_KEY, openPendingTab } from "@/lib/api";
import { safeInternalPath } from "@/lib/redirect";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";

type Status = "idle" | "checking" | "complete" | "incomplete";

// Where to continue after Stripe sends the user back (return_url is fixed)
const readNext = () => {
  try {
    return safeInternalPath(sessionStorage.getItem(ONBOARDING_NEXT_KEY), null);
  } catch {
    return null;
  }
};

const StripeOnboarding = () => {
  const { user, loading: authLoading } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  // Starts as "checking": a signed-in user never sees the setup card flash before the first answer
  const [status, setStatus] = useState<Status>("checking");
  const [requirementsDue, setRequirementsDue] = useState(0);
  const queryClient = useQueryClient();
  const userId = user?.id;

  const returning = searchParams.get("success") === "true" || searchParams.get("refresh") === "true";

  useEffect(() => {
    const next = safeInternalPath(searchParams.get("next"), null);
    if (next) {
      try { sessionStorage.setItem(ONBOARDING_NEXT_KEY, next); } catch { /* private mode */ }
    }
  }, [searchParams]);

  // Only the latest check may set the card: an older answer (another account,
  // or overtaken by "Status aktualisieren") is dropped.
  const checkSeq = useRef(0);
  const checkStatus = useCallback(async () => {
    const seq = ++checkSeq.current;
    setStatus("checking");
    try {
      const data = await api.connectStatus();
      if (seq !== checkSeq.current) return;
      // Dashboard and "Fahrt anbieten" read the same status from the query cache
      if (userId) queryClient.setQueryData(["connect-status", userId], data);
      setRequirementsDue(data.requirements_due ?? 0);
      setStatus(data.onboarded ? "complete" : data.has_account ? "incomplete" : "idle");
    } catch (err) {
      if (seq !== checkSeq.current) return;
      toast.error(err instanceof Error ? err.message : "Status konnte nicht geladen werden.");
      setStatus("idle");
    }
  }, [queryClient, userId]);

  // Keyed on the id, not the user object: AuthContext hands out a new object on
  // INITIAL_SESSION, getSession and every token refresh, which used to start a
  // check (and the "Status wird geprüft …" card) each time. A new account's
  // check supersedes the old one. Signed out, an answer still on its way is
  // dropped and the next account starts from "checking" again.
  useEffect(() => {
    if (userId) {
      checkStatus();
    } else {
      checkSeq.current += 1;
      setStatus("checking");
    }
  }, [userId, checkStatus, returning]);

  const startOnboarding = async () => {
    setBusy(true);
    try {
      const data = await api.connectOnboarding();
      if (data.already_complete) {
        queryClient.invalidateQueries({ queryKey: ["connect-status"] });
        setStatus("complete");
        return;
      }
      if (data.url) window.location.href = data.url;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Die Einrichtung konnte nicht gestartet werden.");
    } finally {
      setBusy(false);
    }
  };

  // Express dashboard in a new tab. Safari/iOS only allows a popup during the
  // tap itself, not after the await, so the tab opens right away and gets its
  // address once the login link is there.
  const openDashboard = async () => {
    const tab = openPendingTab();
    setBusy(true);
    try {
      const data = await api.connectOnboarding();
      if (data.already_complete && data.dashboard_url) {
        if (tab && !tab.closed) tab.location.href = data.dashboard_url;
        else window.location.href = data.dashboard_url; // popup blocked: go there in this tab
        return;
      }
      tab?.close();
      // Stripe needs more details again: continue the setup in this tab
      if (data.url) window.location.href = data.url;
      else checkStatus();
    } catch (err) {
      tab?.close();
      toast.error(err instanceof Error ? err.message : "Stripe konnte gerade nicht geöffnet werden.");
    } finally {
      setBusy(false);
    }
  };

  const continueTo = readNext();

  const card = "rounded-2xl border border-border/70 bg-card p-6 shadow-lift sm:p-8";

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex flex-1 items-center justify-center px-5 py-10 sm:py-16 md:px-4">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-md">
          {authLoading ? (
            <div className="flex justify-center text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
          ) : !user ? (
            <div className={`${card} text-center`}>
              <h1 className="text-2xl font-bold">Bitte zuerst anmelden</h1>
              <Button asChild className="mt-6 w-full sm:w-auto">
                <Link to={`/auth?redirect=${encodeURIComponent("/stripe-onboarding")}`}>Anmelden</Link>
              </Button>
            </div>
          ) : status === "checking" ? (
            <div className={`${card} text-center`}>
              <Loader2 className="mx-auto h-7 w-7 animate-spin" />
              <p className="mt-4 text-muted-foreground">Status wird geprüft …</p>
            </div>
          ) : status === "complete" ? (
            <div className={`${card} text-center`}>
              <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
              <h1 className="mt-4 text-2xl font-bold">Auszahlung eingerichtet</h1>
              <p className="mt-2 text-muted-foreground">
                Die Anteile deiner Mitfahrer überweisen wir frühestens 48 Stunden nach der Fahrt an dein Auszahlungskonto bei Stripe, wenn bis dahin niemand meldet, dass die Fahrt nicht stattgefunden hat. Stripe zahlt das Geld dann automatisch auf dein Bankkonto aus, sobald die Zahlungen dort verbucht sind.
              </p>
              <div className="mt-6 flex flex-col gap-3">
                <Button size="lg" onClick={() => {
                  try { sessionStorage.removeItem(ONBOARDING_NEXT_KEY); } catch { /* ignore */ }
                  navigate(continueTo ?? "/fahrt-erstellen");
                }}>
                  {continueTo ? "Weiter" : "Fahrt anbieten"} <ArrowRight />
                </Button>
                <Button variant="outline" onClick={openDashboard} disabled={busy}>
                  {busy ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    // The full label does not fit a 320px screen; "bei Stripe" from 375px up
                    <span>
                      Auszahlungen <span className="hidden min-[375px]:inline">bei Stripe </span>ansehen
                    </span>
                  )}
                </Button>
              </div>
            </div>
          ) : status === "incomplete" ? (
            <div className={`${card} text-center`}>
              <RefreshCw className="mx-auto h-10 w-10" />
              <h1 className="mt-4 text-2xl font-bold">Fast geschafft</h1>
              <p className="mt-2 text-muted-foreground">
                {requirementsDue > 0
                  ? `Stripe braucht noch ${requirementsDue} Angabe${requirementsDue > 1 ? "n" : ""} von dir.`
                  : "Stripe prüft deine Angaben gerade. Das dauert meist nur wenige Minuten."}
              </p>
              <div className="mt-6 flex flex-col gap-3">
                <Button size="lg" onClick={startOnboarding} disabled={busy}>
                  {busy ? <Loader2 className="animate-spin" /> : "Einrichtung fortsetzen"}
                </Button>
                <Button variant="ghost" onClick={checkStatus}>Status aktualisieren</Button>
              </div>
            </div>
          ) : (
            <div className={card}>
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent">
                <Landmark className="h-5 w-5 text-accent-foreground" />
              </div>
              <h1 className="mt-5 text-3xl font-bold">Geld zurückbekommen</h1>
              <p className="mt-3 text-muted-foreground">
                Als Initiator zahlst du das Taxi. Deine Mitfahrer erstatten dir ihren Anteil über TaxiTeilen.
                Dafür brauchen wir einmalig dein Auszahlungskonto.
              </p>
              <ul className="mt-5 space-y-3 text-sm sm:space-y-2.5">
                <li className="flex gap-2.5"><ShieldCheck className="h-4 w-4 shrink-0 translate-y-0.5" /> Sicher über Stripe, unseren Zahlungsdienstleister</li>
                <li className="flex gap-2.5"><ShieldCheck className="h-4 w-4 shrink-0 translate-y-0.5" /> Dauert ca. 3 Minuten: Name, Geburtsdatum, Adresse, IBAN</li>
                <li className="flex gap-2.5"><ShieldCheck className="h-4 w-4 shrink-0 translate-y-0.5" /> Privat, kein Gewerbe: du teilst nur Kosten</li>
              </ul>
              <Button size="lg" className="mt-7 w-full" onClick={startOnboarding} disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : <>Jetzt einrichten <ArrowRight /></>}
              </Button>
            </div>
          )}
        </motion.div>
      </main>
      <Footer />
    </div>
  );
};

export default StripeOnboarding;
