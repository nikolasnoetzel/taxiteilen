// Admin, tab "Fälle" (P21, AGB § 6 Abs. 6 and 7, § 9 Abs. 1): record an
// objection or a report that came by e-mail to support@taxi-teilen.de, and
// decide the objections that arrived after the execution of the settlement.
// Both hold the settlement like the ones from the app (admin-record-complaint).
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Mail } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { api, type AdminLateObjection, type AdminRecordComplaintInput } from "@/lib/api";
import type { ObjectionReasonCode } from "@/lib/settlement-api";
import { formatDeadline, RECEIPT_PROBLEM_REASONS } from "@/lib/settlement-view";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const EMAIL_OBJECTION_REASONS: { code: ObjectionReasonCode; label: string }[] = [
  ...RECEIPT_PROBLEM_REASONS,
  { code: "other", label: "Anderer Grund" },
];

const REASON_LABEL: Record<string, string> = Object.fromEntries(EMAIL_OBJECTION_REASONS.map((r) => [r.code, r.label]));

const SETTLEMENT_LABEL: Record<string, string> = {
  executing: "wird ausgeführt",
  settled: "abgeschlossen",
};

/** The request for admin-record-complaint, or null while a required field is missing. */
export function complaintInput(form: {
  kind: "objection" | "report";
  ride: string;
  person: string;
  reason: ObjectionReasonCode;
  text: string;
  receivedAt: string;
}): AdminRecordComplaintInput | null {
  const ride = form.ride.trim();
  const person = form.person.trim();
  const text = form.text.trim();
  if (!ride || !person) return null;
  const who = UUID.test(person) ? { user_id: person.toLowerCase() } : { email: person };
  const at = form.receivedAt ? new Date(form.receivedAt) : null;
  if (at && Number.isNaN(at.getTime())) return null;
  const received = at ? { received_at: at.toISOString() } : {};
  if (form.kind === "report") {
    if (!text) return null;
    return { action: "report", ride_group_id: ride, ...who, reason: text, ...received };
  }
  return { action: "objection", ride_group_id: ride, ...who, reason_code: form.reason, ...(text ? { note: text } : {}), ...received };
}

function RecordForm({ onDone }: { onDone: () => void }) {
  const [kind, setKind] = useState<"objection" | "report">("objection");
  const [ride, setRide] = useState("");
  const [person, setPerson] = useState("");
  const [reason, setReason] = useState<ObjectionReasonCode>("amount_wrong");
  const [text, setText] = useState("");
  const [receivedAt, setReceivedAt] = useState("");
  const [busy, setBusy] = useState(false);
  const input = complaintInput({ kind, ride, person, reason, text, receivedAt });

  const submit = async () => {
    if (!input) return;
    setBusy(true);
    try {
      const res = await api.adminRecordComplaint(input);
      toast.success(
        input.action === "report"
          ? "Meldung erfasst. Die Abrechnung wartet, bis du entschieden hast."
          : res.phase === "post_settlement"
            ? "Einspruch erfasst. Der Rest der Abrechnung wartet, bis du entschieden hast."
            : "Einspruch erfasst. Die Abrechnung wartet auf die Prüfung im Tab Belege.",
      );
      setRide("");
      setPerson("");
      setText("");
      setReceivedAt("");
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Was kam per E-Mail?</legend>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={kind === "objection" ? "default" : "outline"}
            className="h-11"
            aria-pressed={kind === "objection"}
            onClick={() => setKind("objection")}
          >
            Einspruch gegen den Beleg
          </Button>
          <Button
            type="button"
            variant={kind === "report" ? "default" : "outline"}
            className="h-11"
            aria-pressed={kind === "report"}
            onClick={() => setKind("report")}
          >
            Meldung zur Fahrt
          </Button>
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="complaint-ride" className="block text-sm font-semibold">Fahrt (ID oder Link)</label>
          <Input id="complaint-ride" className="h-11" value={ride} onChange={(e) => setRide(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="complaint-person" className="block text-sm font-semibold">E-Mail-Adresse oder Nutzer-ID</label>
          <Input id="complaint-person" className="h-11" value={person} onChange={(e) => setPerson(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="complaint-received" className="block text-sm font-semibold">Eingang der E-Mail</label>
          <Input
            id="complaint-received"
            type="datetime-local"
            className="h-11"
            value={receivedAt}
            onChange={(e) => setReceivedAt(e.target.value)}
            aria-describedby="complaint-received-hint"
          />
          <p id="complaint-received-hint" className="text-xs text-muted-foreground">Leer lassen heißt: jetzt. Fristen zählen ab dem Eingang.</p>
        </div>
        {kind === "objection" && (
          <div className="space-y-1.5">
            <label htmlFor="complaint-reason" className="block text-sm font-semibold">Grund</label>
            <select
              id="complaint-reason"
              className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base"
              value={reason}
              onChange={(e) => setReason(e.target.value as ObjectionReasonCode)}
            >
              {EMAIL_OBJECTION_REASONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        <label htmlFor="complaint-text" className="block text-sm font-semibold">
          {kind === "report" ? "Was ist passiert?" : "Notiz (optional)"}
        </label>
        <Textarea id="complaint-text" value={text} maxLength={kind === "report" ? 1900 : 1000} onChange={(e) => setText(e.target.value)} />
      </div>
      <Button className="h-11" disabled={busy || !input} onClick={submit}>
        {busy && <Loader2 className="animate-spin" aria-hidden />}
        {kind === "report" ? "Meldung erfassen" : "Einspruch erfassen"}
      </Button>
      <p className="text-xs text-muted-foreground">
        Hält die Abrechnung an wie ein Einspruch oder eine Meldung aus der App. Einsprüche nimmt TaxiTeilen per E-Mail auch an,
        während die Abrechnung ausgeführt wird und bis 30 Tage nach dem Abschluss. Meldungen gehen nur, bis die Abrechnung
        ausgeführt wird.
      </p>
    </div>
  );
}

function LateObjection({ item, onDone }: { item: AdminLateObjection; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [noRefund, setNoRefund] = useState(false);
  const [busy, setBusy] = useState<"upheld" | "rejected" | null>(null);
  const decide = async (outcome: "upheld" | "rejected") => {
    setBusy(outcome);
    try {
      await api.adminDecideObjection({
        objection_id: item.id, outcome, note: note.trim(), ...(outcome === "upheld" && noRefund ? { no_refund: true } : {}),
      });
      toast.success(outcome === "upheld" ? "Als berechtigt entschieden." : "Abgelehnt.");
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <li className="space-y-3 rounded-2xl border border-border/70 bg-card p-4 text-sm shadow-lift">
      <p className="font-semibold">{item.ride?.routeName ?? item.ride_group_id}</p>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1">
        {item.ride && (
          <>
            <dt className="text-muted-foreground">Abfahrt</dt>
            <dd>{formatDeadline(item.ride.departure_at)}</dd>
            <dt className="text-muted-foreground">Abrechnung</dt>
            <dd>{SETTLEMENT_LABEL[item.ride.settlement_status ?? ""] ?? item.ride.settlement_status ?? "unbekannt"}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Mitfahrer</dt>
        <dd className="min-w-0 break-words">{item.rider.name ?? item.rider.email ?? "gelöscht"}</dd>
        <dt className="text-muted-foreground">Grund</dt>
        <dd>{REASON_LABEL[item.reason_code] ?? item.reason_code}</dd>
        <dt className="text-muted-foreground">Offen seit</dt>
        <dd>{formatDeadline(item.created_at)}</dd>
      </dl>
      {item.note && <p className="whitespace-pre-wrap rounded-xl bg-muted p-3">{item.note}</p>}
      <div className="space-y-1.5">
        <label htmlFor={`objection-note-${item.id}`} className="block font-semibold">Begründung (geht an den Mitfahrer)</label>
        <Textarea id={`objection-note-${item.id}`} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
      </div>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm md:min-h-0">
        <Checkbox checked={noRefund} onCheckedChange={(v) => setNoRefund(v === true)} />
        Keine Erstattung nötig
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="h-11 md:h-9" disabled={busy !== null || note.trim().length < 3} onClick={() => decide("upheld")}>
          {busy === "upheld" && <Loader2 className="animate-spin" aria-hidden />}
          Berechtigt
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-11 md:h-9"
          disabled={busy !== null || note.trim().length < 3}
          onClick={() => decide("rejected")}
        >
          {busy === "rejected" && <Loader2 className="animate-spin" aria-hidden />}
          Ablehnen
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Berechtigt gibt die Auszahlung an den Initiator frei. Buche deshalb vorher die Erstattung: die Korrektur der Buchung
        (geht schon während der Ausführung, der Betrag wird dann von der Auszahlung an den Initiator abgezogen) oder eine
        offene Nachzahlung im Tab Nachzahlungen senken. Ist kein Geld zu erstatten, kreuz „Keine Erstattung nötig“ an.
      </p>
    </li>
  );
}

export function AdminEmailComplaints() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-late-objections"],
    retry: false,
    queryFn: () => api.adminListLateObjections(),
  });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-late-objections"] });
    queryClient.invalidateQueries({ queryKey: ["admin-disputes"] });
    queryClient.invalidateQueries({ queryKey: ["admin-settlements"] });
  };
  const items = data?.objections ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Mail className="h-5 w-5 shrink-0 text-accent" aria-hidden />
          Per E-Mail erhalten
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <RecordForm onDone={refresh} />
        <section className="space-y-3 border-t border-border pt-4" aria-labelledby="late-objections-title">
          <h2 id="late-objections-title" className="font-semibold">Einsprüche nach der Ausführung ({items.length})</h2>
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Wird geladen…</p>
          ) : error ? (
            <p className="text-sm text-destructive">{(error as Error).message}</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-muted-foreground">Keine offenen Einsprüche nach der Ausführung.</p>
          ) : (
            <ul className="space-y-3">
              {items.map((item) => (
                <LateObjection key={item.id} item={item} onDone={refresh} />
              ))}
            </ul>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
