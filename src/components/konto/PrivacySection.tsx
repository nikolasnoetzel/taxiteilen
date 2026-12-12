import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertTriangle, Download, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import { api, ApiRequestError } from "@/lib/api";
import { exportFileName } from "@/lib/konto";
import { KontoBlock, KontoSection } from "./KontoSection";
import type { KontoExit } from "./types";

/** Mein Konto → Datenschutz: data export and account deletion. */
export function PrivacySection({ exit }: { exit: KontoExit }) {
  return (
    <KontoSection
      id="datenschutz"
      title="Datenschutz"
      intro={
        <>
          Was wir speichern und warum, steht in der{" "}
          <Link to="/datenschutz" className="-my-3 inline-flex min-h-11 items-center font-semibold text-foreground underline underline-offset-4">
            Datenschutzerklärung
          </Link>
          .
        </>
      }
    >
      <KontoBlock title="Meine Daten herunterladen">
        <DataExport />
      </KontoBlock>
      <KontoBlock title="Konto löschen">
        <DeleteAccount exit={exit} />
      </KontoBlock>
    </KontoSection>
  );
}

/** Saves `data` as a JSON file (in the iOS home-screen app the file opens in a viewer to share or save). */
function saveJson(data: unknown, fileName: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser time to start the download before the URL goes away
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function DataExport() {
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const data = await api.exportMyData();
      saveJson(data, exportFileName());
      toast.success("Deine Daten sind heruntergeladen.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
        Eine Datei (JSON) mit dem, was wir zu deinem Konto gespeichert haben: Profil, Buchungen, angebotene Fahrten,
        Zahlungen, Auszahlungen und deine Chat-Nachrichten, dazu dein Kundendatensatz bei Stripe (Rechnungsangaben und
        gespeicherte Karten ohne Kartennummer). Daten anderer Personen sind nicht enthalten.
      </p>
      <Button variant="outline" className="mt-3 w-full sm:w-auto" onClick={run} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <Download />}
        Daten herunterladen
      </Button>
    </>
  );
}

type DeleteState =
  | { kind: "closed" }
  | { kind: "checking" }
  | { kind: "blocked"; reasons: string[] }
  | { kind: "confirm"; agreed: boolean; error: string | null }
  | { kind: "deleting" };

function DeleteAccount({ exit }: { exit: KontoExit }) {
  const navigate = useNavigate();
  const [state, setState] = useState<DeleteState>({ kind: "closed" });

  // Step 1: what still stands in the way (nothing changes yet)
  const open = async () => {
    setState({ kind: "checking" });
    try {
      const res = await api.checkAccountDeletion();
      setState(
        res.can_delete
          ? { kind: "confirm", agreed: false, error: null }
          : { kind: "blocked", reasons: res.blockers.map((b) => b.message) },
      );
    } catch (err) {
      setState({ kind: "closed" });
      toast.error((err as Error).message);
    }
  };

  // Step 2: delete for real
  const confirm = async () => {
    setState({ kind: "deleting" });
    exit.begin();
    try {
      await api.deleteAccount();
    } catch (err) {
      exit.abort();
      if (err instanceof ApiRequestError && err.code === "deletion_blocked") {
        // Something changed since step 1 (e.g. a new booking): the server names it
        setState({ kind: "blocked", reasons: [err.message] });
      } else {
        setState({ kind: "confirm", agreed: true, error: (err as Error).message });
      }
      return;
    }
    // The server has already ended every session; this clears the local one
    try {
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      /* the stored session is invalid anyway */
    }
    toast.success("Dein Konto ist gelöscht. Eine Bestätigung ist an deine bisherige E-Mail-Adresse unterwegs.");
    navigate("/", { replace: true });
  };

  const dialogOpen = state.kind !== "closed" && state.kind !== "checking";

  return (
    <>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
        Wir entfernen deinen Namen, deine E-Mail-Adresse, deine Handynummer, deine gespeicherten Karten und deine
        Rechnungsangaben bei Stripe. Buchungen und Zahlungen müssen wir aus steuerlichen Gründen aufbewahren, aber ohne
        deinen Namen und deine Kontaktdaten. Das lässt sich nicht rückgängig machen.
      </p>
      <Button
        variant="outline"
        className="mt-3 w-full border-destructive/40 text-destructive hover:border-destructive sm:w-auto"
        onClick={open}
        disabled={state.kind !== "closed"}
      >
        {state.kind === "checking" ? <Loader2 className="animate-spin" /> : <Trash2 />}
        Konto löschen
      </Button>

      <AlertDialog
        open={dialogOpen}
        onOpenChange={(o) => {
          if (!o && state.kind !== "deleting") setState({ kind: "closed" });
        }}
      >
        <AlertDialogContent>
          {state.kind === "blocked" ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle className="flex items-center justify-center gap-2 sm:justify-start">
                  <AlertTriangle className="h-5 w-5 shrink-0 text-destructive" aria-hidden /> Noch nicht möglich
                </AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-2 text-left">
                    {state.reasons.map((r) => (
                      <p key={r}>{r}</p>
                    ))}
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel className="mt-0">Verstanden</AlertDialogCancel>
              </AlertDialogFooter>
            </>
          ) : (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Konto endgültig löschen?</AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-2 text-left">
                    <p>Das passiert, sobald du bestätigst:</p>
                    <ul className="list-disc space-y-1 pl-5">
                      <li>Du kannst dich nicht mehr anmelden, auf keinem Gerät.</li>
                      <li>Name, E-Mail-Adresse und Handynummer werden entfernt, deine Chat-Nachrichten ersetzt.</li>
                      <li>
                        Bei Stripe entfernen wir deine gespeicherten Karten und die Angaben in deinem Kundendatensatz (Name,
                        E-Mail-Adresse, Rechnungsadresse, USt-IdNr.).
                      </li>
                      <li>Buchungen und Zahlungen bleiben bei uns ohne Namen und Kontaktdaten für die gesetzliche Frist erhalten.</li>
                      <li>
                        Die Zahlungsbelege selbst bewahrt Stripe für diese Frist auf, mit den Angaben vom Bezahlen (zum Beispiel
                        Name auf der Karte).
                      </li>
                    </ul>
                    <p>Zum Schluss bekommst du eine Bestätigung an deine bisherige E-Mail-Adresse.</p>
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>

              <div className="flex min-h-11 items-start gap-3 rounded-xl bg-secondary px-3 py-2">
                <Checkbox
                  id="konto-delete-agree"
                  className="mt-1.5"
                  checked={state.kind === "deleting" || (state.kind === "confirm" && state.agreed)}
                  disabled={state.kind === "deleting"}
                  onCheckedChange={(v) => {
                    if (state.kind === "confirm") setState({ ...state, agreed: v === true, error: null });
                  }}
                />
                <label htmlFor="konto-delete-agree" className="flex-1 cursor-pointer py-1 text-sm font-medium leading-snug">
                  Ja, ich möchte mein Konto mit allen Daten löschen.
                </label>
              </div>

              {state.kind === "confirm" && state.error && (
                <p role="alert" className="text-sm text-destructive">
                  {state.error}
                </p>
              )}

              <AlertDialogFooter className="gap-2 sm:gap-0">
                <AlertDialogCancel className="mt-0" disabled={state.kind === "deleting"}>
                  Abbrechen
                </AlertDialogCancel>
                <Button
                  variant="destructive"
                  onClick={confirm}
                  disabled={state.kind !== "confirm" || !state.agreed}
                >
                  {state.kind === "deleting" && <Loader2 className="animate-spin" />}
                  Endgültig löschen
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
