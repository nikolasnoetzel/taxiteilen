// Admin tab "Moderation" (AGB § 6 Abs. 7, § 11, § 12): reported chat
// messages (remove or keep, with a reason that goes out by mail) and one
// account at a time: warnings ("Verwarnung zurücknehmen"), ban ("Sperre
// aufheben"), the objection lock (only after the warning mail) and the future
// rides of a blocked initiator ("Fahrt auflösen", full refunds). Every action
// runs through admin-moderation, which checks the rules again.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, type ModerationAccount, type ModerationActionInput, type ModerationReportedMessage } from "@/lib/api";
import { formatDeadline } from "@/lib/settlement-view";
import {
  OBJECTION_LOCK_MAX_DAYS,
  SANCTION_EVENT_LABEL,
  WARNINGS_UNTIL_BAN,
  WARNING_STATE_LABEL,
  chatReportReasonLabel,
  dayLabel,
  moderationReasonOk,
  warningState,
} from "@/lib/moderation";

const REPORTS_KEY = ["admin-moderation", "reports"] as const;

/** Open chat reports, grouped by message (admin-moderation list_reports). */
export function useAdminChatReports(enabled: boolean) {
  return useQuery({
    queryKey: REPORTS_KEY,
    enabled,
    retry: false,
    queryFn: async () => (await api.adminModerationReports()).messages,
  });
}

function ReasonField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <Textarea id={id} value={value} rows={2} maxLength={1000} onChange={(e) => onChange(e.target.value)} />
      <p className="text-xs text-muted-foreground">Mindestens 5 Zeichen. Die Begründung steht in der E-Mail an das Konto.</p>
    </div>
  );
}

const spin = (on: boolean) => (on ? <Loader2 className="animate-spin" aria-hidden /> : null);

// ---------------------------------------------------------------------------
// Reported chat messages
// ---------------------------------------------------------------------------

function ReportedMessage({ item, onDone }: { item: ModerationReportedMessage; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"remove_message" | "keep_message" | null>(null);
  const ok = moderationReasonOk(reason);

  const decide = async (action: "remove_message" | "keep_message") => {
    setBusy(action);
    try {
      await api.adminModerationAction({ action, message_id: item.message_id, reason: reason.trim() });
      toast.success(action === "remove_message" ? "Nachricht entfernt." : "Nachricht bleibt stehen.");
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <li className="space-y-3 rounded-2xl border border-border/70 bg-card p-4 text-sm shadow-lift">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="min-w-0 font-semibold">{item.route_name ?? "Fahrt"}</p>
        {item.sent_at && <p className="shrink-0 text-xs text-muted-foreground">gesendet {formatDeadline(item.sent_at)}</p>}
      </div>
      <p className="text-muted-foreground">
        Von {item.author?.name ?? "gelöschtes Konto"}
        {item.author?.email ? ` (${item.author.email})` : ""}
      </p>
      <blockquote className="break-words rounded-xl border border-border bg-muted/50 px-3 py-2">
        {item.text ?? "Nachricht nicht mehr vorhanden."}
      </blockquote>
      <ul className="space-y-1.5">
        {item.reports.map((r) => (
          <li key={r.id} className="text-xs">
            <span className="font-semibold">{chatReportReasonLabel(r.reason_code)}</span>
            {r.note ? `: ${r.note}` : ""}
            <span className="text-muted-foreground">
              {" "}
              ({r.reporter.name ?? "gelöschtes Konto"}, {formatDeadline(r.created_at)})
            </span>
          </li>
        ))}
      </ul>
      {item.removed ? (
        <p className="text-muted-foreground">Schon entfernt.</p>
      ) : (
        <>
          <ReasonField id={`mod-msg-${item.message_id}`} label="Begründung" value={reason} onChange={setReason} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="destructive" className="h-11 md:h-9" disabled={!ok || busy !== null} onClick={() => decide("remove_message")}>
              {spin(busy === "remove_message")}Nachricht entfernen
            </Button>
            <Button size="sm" variant="outline" className="h-11 md:h-9" disabled={!ok || busy !== null} onClick={() => decide("keep_message")}>
              {spin(busy === "keep_message")}Stehen lassen
            </Button>
          </div>
        </>
      )}
    </li>
  );
}

function ReportQueue() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useAdminChatReports(true);
  const refresh = () => queryClient.invalidateQueries({ queryKey: REPORTS_KEY });
  return (
    <section className="space-y-3" aria-labelledby="mod-reports">
      <h2 id="mod-reports" className="font-display text-lg font-bold">
        Gemeldete Chat-Nachrichten
      </h2>
      {isLoading ? (
        <p className="text-muted-foreground">Meldungen werden geladen…</p>
      ) : error ? (
        <p className="text-destructive">{(error as Error).message}</p>
      ) : !data || data.length === 0 ? (
        <p className="text-muted-foreground">Keine offenen Meldungen.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {data.map((item) => (
            <ReportedMessage key={item.message_id} item={item} onDone={refresh} />
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Account: warnings, ban, objection lock, future rides
// ---------------------------------------------------------------------------

function AccountPanel({ account, onChanged }: { account: ModerationAccount; onChanged: () => void }) {
  const [reason, setReason] = useState("");
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState<string | null>(null);
  const { user } = account;
  const ok = moderationReasonOk(reason);
  const blocked = Boolean(user.blocked_at) && !user.deleted_at;
  const locked = Boolean(account.objections.suspended_until);

  const run = async (key: string, input: ModerationActionInput, done: string) => {
    setBusy(key);
    try {
      await api.adminModerationAction(input);
      toast.success(done);
      setReason("");
      onChanged();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (user.own) {
    return <p className="text-muted-foreground">Das ist dein eigenes Konto. Darüber entscheidet ein anderer Admin.</p>;
  }

  return (
    <div className="space-y-5 rounded-2xl border border-border/70 bg-card p-4 text-sm shadow-lift">
      <div className="space-y-1">
        <p className="font-semibold">{user.full_name ?? "ohne Namen"}</p>
        <p className="break-all text-muted-foreground">{user.email ?? "keine E-Mail"}</p>
        <p>
          {user.deleted_at
            ? `Konto gelöscht am ${dayLabel(user.deleted_at)}.`
            : blocked
              ? `Gesperrt seit ${dayLabel(user.blocked_at)}.`
              : "Nicht gesperrt."}{" "}
          Verwarnungen, die mitzählen: {account.active_count} von {WARNINGS_UNTIL_BAN}.
        </p>
        {blocked && account.ban_basis_gone && (
          <p role="status" className="rounded-xl border border-border bg-muted/50 px-3 py-2">
            Die Sperre beruht nicht auf drei Verwarnungen, die bei ihrem Beginn mitzählten. War das Konto wegen Verwarnungen gesperrt,
            bitte die Sperre aufheben (AGB § 12 Abs. 3). Eine Sperre wegen Belegfälschung oder eines schweren Verstoßes bleibt.
          </p>
        )}
      </div>

      <ReasonField id={`mod-reason-${user.user_id}`} label="Begründung für die nächste Aktion" value={reason} onChange={setReason} />

      <section className="space-y-2" aria-label="Verwarnungen">
        <h3 className="font-semibold">Verwarnungen</h3>
        {account.warnings.length === 0 ? (
          <p className="text-muted-foreground">Keine.</p>
        ) : (
          <ul className="space-y-2">
            {account.warnings.map((w) => {
              const state = warningState(w);
              return (
                <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2">
                  <div className="min-w-0">
                    <p className="font-medium">{w.reason_label}</p>
                    <p className="text-xs text-muted-foreground">
                      {dayLabel(w.created_at)}, {WARNING_STATE_LABEL[state]}
                      {state === "active" ? ` bis ${dayLabel(w.expires_at)}` : ""}
                      {w.revoke_reason ? `: ${w.revoke_reason}` : ""}
                    </p>
                  </div>
                  {state !== "revoked" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-11 md:h-9"
                      disabled={!ok || busy !== null}
                      onClick={() => run(`revoke-${w.id}`, { action: "revoke_warning", strike_id: w.id, reason: reason.trim() }, "Verwarnung zurückgenommen.")}
                    >
                      {spin(busy === `revoke-${w.id}`)}Verwarnung zurücknehmen
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {blocked && (
          <Button
            size="sm"
            className="h-11 md:h-9"
            disabled={!ok || busy !== null}
            onClick={() => run("lift", { action: "lift_ban", user_id: user.user_id, reason: reason.trim() }, "Sperre aufgehoben.")}
          >
            {spin(busy === "lift")}Sperre aufheben
          </Button>
        )}
      </section>

      <section className="space-y-2" aria-label="Einsprüche">
        <h3 className="font-semibold">Einsprüche über die App</h3>
        <p className="text-muted-foreground">
          In den letzten 180 Tagen: {account.objections.total_180d} Einsprüche, davon {account.objections.rejected_180d} abgelehnt.{" "}
          {locked ? `Gesperrt bis ${dayLabel(account.objections.suspended_until)}.` : "Nicht gesperrt."}{" "}
          {account.objections.warning_sent_at ? `Warn-Mail verschickt am ${dayLabel(account.objections.warning_sent_at)}.` : "Noch keine Warn-Mail."}
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-11 md:h-9"
            disabled={busy !== null || Boolean(user.deleted_at)}
            onClick={() => run("warn", { action: "objection_warning", user_id: user.user_id }, "Warn-Mail verschickt.")}
          >
            {spin(busy === "warn")}Warn-Mail schicken
          </Button>
          {locked ? (
            <Button
              size="sm"
              variant="outline"
              className="h-11 md:h-9"
              disabled={!ok || busy !== null}
              onClick={() => run("unlock", { action: "objection_unlock", user_id: user.user_id, reason: reason.trim() }, "Einspruchssperre aufgehoben.")}
            >
              {spin(busy === "unlock")}Einspruchssperre aufheben
            </Button>
          ) : (
            <>
              <div className="space-y-1.5">
                <label htmlFor={`mod-days-${user.user_id}`} className="block font-semibold">
                  Tage
                </label>
                <Input
                  id={`mod-days-${user.user_id}`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={OBJECTION_LOCK_MAX_DAYS}
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                  className="h-11 w-24"
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-11 md:h-9"
                disabled={!ok || busy !== null || !account.objections.warning_sent_at || !(days >= 1 && days <= OBJECTION_LOCK_MAX_DAYS)}
                onClick={() => run("lock", { action: "objection_lock", user_id: user.user_id, days, reason: reason.trim() }, "Einsprüche gesperrt.")}
              >
                {spin(busy === "lock")}Einsprüche sperren
              </Button>
            </>
          )}
        </div>
        {!account.objections.warning_sent_at && !locked && (
          <p className="text-xs text-muted-foreground">Sperren geht erst nach der Warn-Mail (AGB § 6 Abs. 7).</p>
        )}
      </section>

      <section className="space-y-2" aria-label="Künftige Fahrten">
        <h3 className="font-semibold">Künftige Fahrten als Initiator</h3>
        {account.future_rides.length === 0 ? (
          <p className="text-muted-foreground">Keine.</p>
        ) : (
          <ul className="space-y-2">
            {account.future_rides.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2">
                <div className="min-w-0">
                  <p className="font-medium">{r.route_name ?? "Fahrt"}</p>
                  <p className="text-xs text-muted-foreground">{formatDeadline(r.departure_at)}</p>
                </div>
                {blocked && r.status !== "initiator_needed" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-11 text-destructive md:h-9"
                    disabled={busy !== null}
                    onClick={() => run(`ride-${r.id}`, { action: "dissolve_rides", user_id: user.user_id, ride_group_id: r.id }, "Fahrt aufgelöst, alle Mitfahrer werden voll erstattet.")}
                  >
                    {spin(busy === `ride-${r.id}`)}Fahrt auflösen
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {blocked && account.future_rides.length > 1 && (
          <Button
            size="sm"
            variant="destructive"
            className="h-11 md:h-9"
            disabled={busy !== null}
            onClick={() => run("rides", { action: "dissolve_rides", user_id: user.user_id }, "Künftige Fahrten aufgelöst, alle Mitfahrer werden voll erstattet.")}
          >
            {spin(busy === "rides")}Alle künftigen Fahrten auflösen
          </Button>
        )}
        {blocked && <p className="text-xs text-muted-foreground">Gesperrter Initiator: Mitfahrer bekommen ihre Zahlung vollständig zurück (AGB § 12 Abs. 5).</p>}
      </section>

      {account.events.length > 0 && (
        <section className="space-y-1" aria-label="Verlauf">
          <h3 className="font-semibold">Verlauf</h3>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {account.events.map((e, i) => (
              <li key={`${e.created_at}-${i}`}>
                {dayLabel(e.created_at)}: {SANCTION_EVENT_LABEL[e.kind] ?? e.kind}
                {e.reason ? ` (${e.reason})` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function AccountLookup() {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const { data, isFetching, error, refetch } = useQuery({
    queryKey: ["admin-moderation", "account", submitted],
    enabled: submitted !== null,
    retry: false,
    queryFn: () => {
      const q = submitted ?? "";
      return api.adminModerationLookup(q.includes("@") ? { email: q } : { user_id: q });
    },
  });

  return (
    <section className="space-y-3" aria-labelledby="mod-account">
      <h2 id="mod-account" className="font-display text-lg font-bold">
        Konto prüfen
      </h2>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const q = query.trim().toLowerCase();
          if (q) setSubmitted(q);
        }}
      >
        <div className="min-w-0 flex-1 space-y-1.5">
          <label htmlFor="mod-lookup" className="block text-sm font-semibold">
            E-Mail-Adresse oder Konto-ID
          </label>
          <Input id="mod-lookup" value={query} onChange={(e) => setQuery(e.target.value)} className="h-11" autoComplete="off" />
        </div>
        <Button type="submit" className="h-11" disabled={!query.trim() || isFetching}>
          {isFetching ? <Loader2 className="animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />}
          Suchen
        </Button>
      </form>
      {error ? <p className="text-destructive">{(error as Error).message}</p> : null}
      {data && <AccountPanel account={data} onChanged={() => void refetch()} />}
    </section>
  );
}

export function AdminModeration() {
  return (
    <div className="space-y-8">
      <ReportQueue />
      <AccountLookup />
    </div>
  );
}
