// Admin, tab "Belege" (payout decoupling): the platform balance as cron-payout
// last saw it (verfügbar, gebunden für laufende Fahrten, frei) and the items
// that wait for platform money (money_waits). Refunds and transfers from the
// riders' payments never wait; only advances, waivers, transfers without
// source and refunds or transfers Stripe refused or holds show up here.
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Wallet } from "lucide-react";
import { api } from "@/lib/api";
import { formatEuro } from "@/lib/pricing";
import { formatTime } from "@/lib/format";
import { formatDay } from "@/lib/settlement-view";
import type { AdminPlatformMoney, MoneyWaitKind, MoneyWaitReason } from "@/lib/settlement-api";

/** The one payout rule (same wording in the alert and the docs). */
export const PLATFORM_PAYOUT_RULE = "Nur auszahlen, wenn in /admin nichts wartet, und dann höchstens den freien Betrag.";

export const MONEY_WAIT_LABEL: Record<MoneyWaitKind, string> = {
  settlement_refund: "Erstattung",
  settlement_transfer: "Auszahlung",
  topup_advance: "Vorschuss",
  topup_waive: "Verzicht",
  topup_share: "Anteil außerhalb von Stripe",
};

export const MONEY_WAIT_REASON: Record<MoneyWaitReason, string> = {
  platform_balance: "Guthaben reicht nicht",
  stripe_balance_refused: "Stripe hat abgelehnt",
  stripe_refund_pending: "Stripe hält zurück",
};

/** Section "money" of admin-list-settlements (null: migration not applied yet). */
export function useAdminPlatformMoney(enabled: boolean) {
  return useQuery({
    queryKey: ["admin-settlements", "money"],
    enabled,
    retry: false,
    queryFn: async (): Promise<AdminPlatformMoney | null> => {
      const res = await api.adminListSettlements({ limit: 1 });
      return res.money ?? null;
    },
  });
}

const euroOrDash = (cents: number | null) => (cents == null ? "unbekannt" : formatEuro(cents));

export function AdminMoneyWaitsView({ money }: { money: AdminPlatformMoney }) {
  const waits = money.waits ?? [];
  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="platform-money-heading">
      <div className="mb-2 flex items-center gap-2">
        <Wallet className="h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
        <h2 id="platform-money-heading" className="font-display text-lg font-semibold">Plattform-Guthaben</h2>
      </div>
      <p className="text-sm text-foreground">
        Verfügbar {euroOrDash(money.available_cents)}, gebunden für laufende Fahrten {euroOrDash(money.reserved_cents)},
        frei {euroOrDash(money.free_cents)}.{money.checked_at ? ` Stand ${formatTime(money.checked_at)}.` : ""}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">{PLATFORM_PAYOUT_RULE}</p>
      <h3 className="mt-4 text-sm font-semibold">Wartet auf Guthaben ({waits.length})</h3>
      {waits.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">Nichts wartet.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {waits.map((w) => (
            <li key={w.id} className="rounded-lg border border-border px-3 py-2 text-sm">
              <p className="break-words">
                {MONEY_WAIT_LABEL[w.item_kind] ?? w.item_kind} · {formatEuro(w.amount_cents)} ·{" "}
                {MONEY_WAIT_REASON[w.reason] ?? w.reason} · seit {formatDay(w.since)}
                {w.expected_at ? ` · voraussichtlich ab ${formatDay(w.expected_at)}` : ""}
              </p>
              <Link to={`/fahrt/${w.ride_group_id}`} className="text-xs text-primary underline underline-offset-2">
                {w.route_label ?? "Fahrt öffnen"}
                {w.departure_at ? `, ${formatDay(w.departure_at)}` : ""}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function AdminMoneyWaits() {
  const { data } = useAdminPlatformMoney(true);
  if (!data) return null;
  return <AdminMoneyWaitsView money={data} />;
}
