// "Mein Konto": notice for open Nachzahlungen (D2.D5). An open top-up blocks
// new bookings, new rides and the account deletion, so it sits at the top.
import { Link } from "react-router-dom";
import { useSettlementActions } from "@/hooks/use-settlement";
import { formatEuro } from "@/lib/pricing";
import { formatDeadline } from "@/lib/settlement-view";

export function OpenTopupNotice() {
  const { data } = useSettlementActions(true);
  const open = (data ?? []).filter((a) => a.action === "topup_payment");
  if (!open.length) return null;
  const total = open.reduce((sum, a) => sum + (a.amount_cents ?? 0), 0);
  return (
    <section
      aria-labelledby="open-topup-title"
      className="rounded-2xl border border-amber-500/50 bg-amber-50 p-5 dark:bg-amber-950/30"
      data-testid="open-topup-notice"
    >
      <h2 id="open-topup-title" className="font-display text-lg font-bold">
        {open.length === 1 ? "Eine Nachzahlung ist offen" : `${open.length} Nachzahlungen sind offen`}
      </h2>
      <p className="mt-2 text-sm leading-relaxed">
        Das Taxi war laut Beleg teurer als die Puffergrenze, alle zahlen den Mehrbetrag zu gleichen Teilen. Offen sind noch{" "}
        {formatEuro(total)}. Bis sie bezahlt sind, kannst du keine Fahrten buchen oder anlegen und dein Konto nicht löschen.
      </p>
      <ul className="mt-3 space-y-2">
        {open.map((a) => (
          <li key={a.ride_group_id}>
            <Link
              to={`/fahrt/${a.ride_group_id}#abrechnung`}
              className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
            >
              {a.amount_cents != null ? `${formatEuro(a.amount_cents)} bezahlen` : "Nachzahlung ansehen"}
              {a.due_at ? `, Frist bis ${formatDeadline(a.due_at)}` : ""}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
