// Admin tab "Nachzahlungen" (D2.D4): open top-ups of riders, ordered by due
// date, with the actions of admin-topup-action. Every action carries the row
// version (expected_version); the server refuses stale ones.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api, ApiRequestError } from "@/lib/api";
import { formatEuro } from "@/lib/pricing";
import { formatDeadline, parseEuroInput } from "@/lib/settlement-view";
import type { AdminTopupAction, AdminTopupRow } from "@/lib/settlement-api";
import { EuroInput } from "./controls";

export const TOPUP_STATUS_LABEL: Record<string, string> = {
  scheduled: "geplant",
  processing: "wird abgebucht",
  action_required: "Link verschickt",
  defaulted: "Frist abgelaufen",
  succeeded: "bezahlt",
  waived: "erlassen",
  canceled: "storniert",
};

const WAIVE_REASONS: { value: Extract<AdminTopupAction, { action: "waive" }>["reason"]; label: string }[] = [
  { value: "goodwill", label: "Kulanz" },
  { value: "uncollectible", label: "nicht eintreibbar" },
  { value: "dispute_lost", label: "Rückbuchung verloren" },
  { value: "correction", label: "Korrektur" },
  { value: "other", label: "Anderes" },
];

/** Open top-ups from admin-list-settlements (section "topups"). */
export function useAdminTopups(enabled: boolean) {
  return useQuery({
    queryKey: ["admin-settlements", "topups"],
    enabled,
    retry: false,
    queryFn: async (): Promise<AdminTopupRow[]> => {
      const res = await api.adminListSettlements({ limit: 1 });
      return res.topups ?? [];
    },
  });
}

function TopupRow({ row, onDone }: { row: AdminTopupRow; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [share, setShare] = useState("");
  const [fee, setFee] = useState("");
  const [days, setDays] = useState(7);
  const [reason, setReason] = useState<(typeof WAIVE_REASONS)[number]["value"]>("goodwill");
  const shareCents = parseEuroInput(share);
  const feeCents = parseEuroInput(fee);
  const reduceOk =
    shareCents !== null && feeCents !== null && shareCents <= row.share_cents && feeCents <= row.fee_cents &&
    shareCents + feeCents < row.amount_cents;
  const open = row.status === "action_required" || row.status === "defaulted";

  const run = async (action: AdminTopupAction) => {
    setBusy(action.action);
    try {
      await api.adminTopupAction({ ...action, topup_id: row.id, expected_version: row.version });
      toast.success("Gespeichert.");
      onDone();
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "version_conflict") onDone();
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const spin = (key: string) => (busy === key ? <Loader2 className="animate-spin" aria-hidden /> : null);

  return (
    <li className="space-y-3 rounded-2xl border border-border/70 bg-card p-4 text-sm shadow-lift">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="min-w-0 font-semibold">{row.route}</p>
        <p className="shrink-0 font-display text-lg font-bold">{formatEuro(row.amount_cents)}</p>
      </div>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1">
        <dt className="text-muted-foreground">Abfahrt</dt>
        <dd>{formatDeadline(row.departure_at)}</dd>
        <dt className="text-muted-foreground">Mitfahrer</dt>
        <dd>{row.rider_name ?? "gelöscht"}</dd>
        <dt className="text-muted-foreground">Status</dt>
        <dd>
          {TOPUP_STATUS_LABEL[row.status] ?? row.status}
          {row.failure_code ? ` (${row.decline_code ?? row.failure_code})` : ""}
        </dd>
        <dt className="text-muted-foreground">Frist</dt>
        <dd>{row.due_at ? formatDeadline(row.due_at) : "keine Frist"}</dd>
        <dt className="text-muted-foreground">Versuche / Erinnerungen</dt>
        <dd>
          {row.offsession_attempts} / {row.reminders_sent}
        </dd>
        <dt className="text-muted-foreground">Anteil / Gebühr</dt>
        <dd>
          {formatEuro(row.share_cents)} / {formatEuro(row.fee_cents)}
        </dd>
        <dt className="text-muted-foreground">Offen für Initiator</dt>
        <dd>{formatEuro(row.owed_to_initiator_cents)}</dd>
        {row.dispute_status !== "none" && (
          <>
            <dt className="text-muted-foreground">Rückbuchung</dt>
            <dd className="font-bold text-destructive">{row.dispute_status}</dd>
          </>
        )}
      </dl>

      <div className="flex flex-wrap gap-2">
        {open && (
          <Button size="sm" variant="outline" className="h-11 md:h-9" disabled={busy !== null} onClick={() => run({ action: "resend_link" })}>
            {spin("resend_link")}Link erneut senden
          </Button>
        )}
        {row.status === "action_required" && (
          <Button size="sm" variant="outline" className="h-11 md:h-9" disabled={busy !== null} onClick={() => run({ action: "retry_off_session" })}>
            {spin("retry_off_session")}Karte erneut belasten
          </Button>
        )}
        {(row.status === "scheduled" || row.status === "action_required") && (
          <Button size="sm" variant="outline" className="h-11 text-destructive md:h-9" disabled={busy !== null} onClick={() => run({ action: "cancel" })}>
            {spin("cancel")}Stornieren
          </Button>
        )}
      </div>

      {row.status === "action_required" && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <label htmlFor={`topup-days-${row.id}`} className="block font-semibold">Frist verlängern um</label>
            <select
              id={`topup-days-${row.id}`}
              className="h-11 rounded-xl border border-input bg-background px-3 text-base"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
            >
              {Array.from({ length: 14 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {d} {d === 1 ? "Tag" : "Tage"}
                </option>
              ))}
            </select>
          </div>
          <Button size="sm" variant="outline" className="h-11" disabled={busy !== null} onClick={() => run({ action: "extend_deadline", days })}>
            {spin("extend_deadline")}Verlängern
          </Button>
        </div>
      )}

      {open && (
        <div className="space-y-2 border-t border-border pt-3">
          <Button
            size="sm"
            variant="outline"
            className="h-11 md:h-9"
            disabled={busy !== null}
            onClick={() => run({ action: "mark_paid_out_of_band", cents: row.amount_cents })}
          >
            {spin("mark_paid_out_of_band")}Außerhalb bezahlt ({formatEuro(row.amount_cents)})
          </Button>
          <div className="grid gap-2 sm:grid-cols-2">
            <EuroInput id={`topup-share-${row.id}`} label="Neuer Anteil" large={false} value={share} onChange={setShare} />
            <EuroInput id={`topup-fee-${row.id}`} label="Neue Gebühr" large={false} value={fee} onChange={setFee} />
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-11 md:h-9"
            disabled={busy !== null || !reduceOk}
            onClick={() => shareCents !== null && feeCents !== null && run({ action: "reduce_claim", share_cents: shareCents, fee_cents: feeCents })}
          >
            {spin("reduce_claim")}Forderung senken
          </Button>
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1.5">
              <label htmlFor={`topup-waive-${row.id}`} className="block font-semibold">Erlassen, Grund</label>
              <select
                id={`topup-waive-${row.id}`}
                className="h-11 rounded-xl border border-input bg-background px-3 text-base"
                value={reason}
                onChange={(e) => setReason(e.target.value as typeof reason)}
              >
                {WAIVE_REASONS.map((w) => (
                  <option key={w.value} value={w.value}>
                    {w.label}
                  </option>
                ))}
              </select>
            </div>
            <Button size="sm" variant="outline" className="h-11" disabled={busy !== null} onClick={() => run({ action: "waive", reason })}>
              {spin("waive")}Erlassen
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Erlassen: Die Plattform zahlt dem Initiator den offenen Anteil.</p>
        </div>
      )}
    </li>
  );
}

export function AdminTopups() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useAdminTopups(true);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin-settlements"] });
  if (isLoading) return <p className="py-12 text-center text-muted-foreground">Nachzahlungen werden geladen…</p>;
  if (error) return <p className="py-12 text-center text-destructive">{(error as Error).message}</p>;
  const rows = data ?? [];
  if (!rows.length) return <p className="py-12 text-center text-muted-foreground">Keine offenen Nachzahlungen.</p>;
  return (
    <ul className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {rows.map((r) => (
        <TopupRow key={r.id} row={r} onDone={refresh} />
      ))}
    </ul>
  );
}
