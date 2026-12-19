import { Link, Navigate } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowRight, Crown, Loader2, Plus, UserRound } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { ConnectStatus } from "@/components/ConnectStatus";
import { RoutePath } from "@/components/RoutePath";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useProfile } from "@/hooks/use-profile";
import { useMyRides, type MyRide } from "@/hooks/use-rides";
import { useRoutes } from "@/hooks/use-routes";
import { moneyOutcome } from "@/lib/money";
import { formatDepartureShort, formatEuro } from "@/lib/format";
import { useSettlementActions } from "@/hooks/use-settlement";
import {
  actionLabel,
  chipOf,
  formatDeadline,
  isSettledPayment,
  settledMoneyText,
  settlementStillOpen,
  type ChipTone,
} from "@/lib/settlement-view";
import type { SettlementActionRow } from "@/integrations/supabase/types";

const chipCls: Record<ChipTone, string> = {
  amber: "bg-accent text-accent-foreground",
  red: "bg-destructive text-destructive-foreground",
  neutral: "bg-secondary text-foreground",
  success: "bg-success text-success-foreground",
};

// The badge says what happened to the booking; the money line next to it says
// what happened to the money (from the payment row, see lib/money.ts — same
// rule as RideDetail's "Deine Buchung").
const membershipLabel: Record<string, { label: string; cls: string }> = {
  pending_payment: { label: "Zahlung ausstehend", cls: "bg-accent text-accent-foreground" },
  active: { label: "Dabei", cls: "bg-success text-success-foreground" },
  cancelled_free: { label: "Storniert", cls: "bg-muted text-muted-foreground" },
  cancelled_late: { label: "Storniert", cls: "bg-muted text-muted-foreground" },
  no_show: { label: "Nicht erschienen", cls: "bg-destructive text-destructive-foreground" },
  expired: { label: "Abgelaufen", cls: "bg-muted text-muted-foreground" },
};

const Dashboard = () => {
  const { user, loading } = useAuth();
  const { data: profile } = useProfile();
  const { data: rides, isLoading } = useMyRides();
  const { data: routes } = useRoutes();
  const routeMap = new Map((routes ?? []).map((r) => [r.id, r]));

  // Receipt settlement (F.8): only asked for when the user has a receipt ride,
  // so dashboards with fixed-price rides only make no extra request.
  const hasReceiptRides = (rides ?? []).some((r) => r.group.settlement_model === "receipt");
  const { data: settlementActions } = useSettlementActions(hasReceiptRides);
  const actionByRide = new Map<string, SettlementActionRow>((settlementActions ?? []).map((a) => [a.ride_group_id, a]));
  const todo = (settlementActions ?? []).filter((a) => a.action);

  // Signed out: on to the login. <Navigate> navigates in an effect (a
  // navigate() call during render is ignored on the first render, which left
  // a blank page), and replace keeps /dashboard out of the history, so Back
  // from the login returns to the page before instead of to a blank one.
  if (!loading && !user) {
    return <Navigate to={`/auth?redirect=${encodeURIComponent("/dashboard")}`} replace />;
  }

  const now = Date.now();
  const upcoming = (rides ?? []).filter(
    (r) => (new Date(r.group.departure_at).getTime() >= now ||
      // Receipt rides stay here after departure until they are settled (F.8)
      (r.group.settlement_model === "receipt" && settlementStillOpen(actionByRide.get(r.group.id)?.status))) &&
      !["cancelled"].includes(r.group.status) &&
      ["pending_payment", "active"].includes(r.membership.status)
  );
  const past = (rides ?? []).filter((r) => !upcoming.includes(r));

  const RideRow = ({ ride }: { ride: MyRide }) => {
    const route = routeMap.get(ride.group.route_id);
    if (!route) return null;
    const from = ride.group.direction === "to_hub" ? route.city.name : route.hub.name;
    const to = ride.group.direction === "to_hub" ? route.hub.name : route.city.name;
    const isInitiator = ride.membership.role === "initiator";
    const badge =
      ride.group.status === "cancelled"
        ? { label: "Fahrt abgesagt", cls: "bg-muted text-muted-foreground" }
        : membershipLabel[ride.membership.status] ?? membershipLabel.active;
    const live = ["active", "pending_payment"].includes(ride.membership.status);
    const outcome = moneyOutcome(ride.membership.status, ride.payment);
    const amount = ride.payment ? formatEuro(ride.payment.amount_cents) : "";
    // Initiators pay the driver, not the app: only a refund (after a takeover) concerns them
    const receipt = ride.group.settlement_model === "receipt";
    const actionRow = actionByRide.get(ride.group.id) ?? null;
    const chip = receipt ? chipOf(actionRow ?? { chip: null, due_at: null, amount_cents: null }) : null;
    // The top-up chips carry the top-up amount: an open one keeps the booking
    // from reading as "gezahlt", a paid one is added to the text.
    const topupBrief =
      actionRow?.chip === "topup_open" || actionRow?.chip === "topup_scheduled"
        ? { status: "action_required" }
        : actionRow?.chip === "topup_paid"
          ? { status: "succeeded", amount_cents: actionRow.amount_cents }
          : null;
    const moneyText =
      receipt && !isInitiator && ride.payment && isSettledPayment(ride.payment, topupBrief)
        ? settledMoneyText(ride.payment, topupBrief)
        : outcome === "refunded"
        ? `${amount} erstattet`
        : isInitiator
          ? null
          : outcome === "kept"
            ? receipt
              // AGB § 8 Abs. 1: a late cancel or no-show of a receipt ride is
              // settled by the receipt, nothing is simply kept
              ? `${amount} gezahlt, abgerechnet wird nach dem Beleg`
              : `${amount} einbehalten`
            : outcome === "processing"
              ? `${amount} in Bearbeitung`
              : outcome === "paid"
                ? `${amount} gezahlt`
                : live
                  ? null
                  : "nichts abgebucht";

    return (
      <Link
        to={`/fahrt/${ride.group.id}`}
        className="group flex items-center gap-3 rounded-2xl border border-border/70 bg-card p-4 shadow-lift transition-all hover:-translate-y-0.5 hover:shadow-lift-lg max-md:active:scale-[0.99] sm:gap-4 sm:p-5"
      >
        <div className="min-w-0 flex-1">
          {/* Phones: origin above destination, full names (no truncation) */}
          <RoutePath from={from} to={to} compact stacked className="[&_span]:!text-[15px]" />
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-muted-foreground">
              {formatDepartureShort(ride.group.departure_at)}
            </span>
            <span className={`rounded-full px-2.5 py-0.5 font-bold ${badge.cls}`}>{badge.label}</span>
            {isInitiator && (
              <span className="flex items-center gap-1 rounded-full bg-secondary px-2.5 py-0.5 font-bold">
                <Crown className="h-3 w-3" /> Initiator
              </span>
            )}
            {chip && <span className={`rounded-full px-2.5 py-0.5 font-bold ${chipCls[chip.tone]}`}>{chip.label}</span>}
            {!receipt && hasReceiptRides && !isInitiator && (
              <span className="rounded-full bg-secondary px-2.5 py-0.5 font-bold">Fester Preis</span>
            )}
            {moneyText && <span className="text-muted-foreground">{moneyText}</span>}
          </div>
        </div>
        <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-1" />
      </Link>
    );
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />

      <main className="flex-1">
        <div className="container max-w-3xl py-10 md:py-14">
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
            <h1 className="break-words text-3xl font-bold md:text-4xl">
              Moin{profile?.full_name ? `, ${profile.full_name.split(" ")[0]}` : ""} 👋
            </h1>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <p className="text-muted-foreground">Deine Fahrten und Einstellungen.</p>
              <Link
                to="/konto"
                className="-my-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold underline underline-offset-4"
              >
                <UserRound className="h-4 w-4" aria-hidden /> Mein Konto
              </Link>
            </div>
          </motion.div>

          {/* Zu erledigen (receipt rides only, F.8) */}
          {todo.length > 0 && (
            <section aria-labelledby="todo-title" className="mt-8">
              <h2 id="todo-title" className="mb-4 font-display text-xl font-bold">Zu erledigen</h2>
              <ul className="space-y-3">
                {todo.map((a) => {
                  const ride = (rides ?? []).find((r) => r.group.id === a.ride_group_id);
                  const route = ride ? routeMap.get(ride.group.route_id) : undefined;
                  const label = actionLabel(a.action);
                  const name = ride && route
                    ? ride.group.direction === "to_hub"
                      ? `${route.city.name} → ${route.hub.name}`
                      : `${route.hub.name} → ${route.city.name}`
                    : "Deine Fahrt";
                  return (
                    <li key={a.ride_group_id}>
                      <Link
                        to={a.action === "upload_receipt" ? `/fahrt/${a.ride_group_id}?beleg=1` : `/fahrt/${a.ride_group_id}#abrechnung`}
                        className="group flex min-h-11 items-center gap-3 rounded-2xl border border-accent bg-accent/10 p-4 transition-colors hover:bg-accent/20"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold">
                            {label}
                            {a.action === "topup_payment" && a.amount_cents != null ? `: ${formatEuro(a.amount_cents)}` : ""}
                          </p>
                          <p className="mt-0.5 break-words text-xs text-muted-foreground">
                            {name}
                            {a.due_at ? ` · bis ${formatDeadline(a.due_at)}` : ""}
                          </p>
                        </div>
                        <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-1" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* Connect status (shared with Mein Konto → Auszahlungen) */}
          <div className="mt-8 rounded-2xl border border-border/70 bg-card p-5 shadow-lift">
            <ConnectStatus returnPath="/dashboard" />
          </div>

          {/* Upcoming */}
          <div className="mt-10">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="min-w-0 font-display text-xl font-bold">Kommende Fahrten</h2>
              <Button size="sm" variant="outline" className="h-11 shrink-0 md:h-9" asChild>
                <Link to="/fahrt-erstellen"><Plus /> Neue Fahrt</Link>
              </Button>
            </div>
            {isLoading ? (
              <div className="flex items-center justify-center py-10 text-muted-foreground">
                <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Laden …
              </div>
            ) : upcoming.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border p-8 text-center">
                <p className="text-sm text-muted-foreground">
                  Keine kommenden Fahrten.{" "}
                  <Link to="/suche" className="py-3 font-semibold text-foreground underline underline-offset-4">
                    Jetzt eine finden
                  </Link>
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {upcoming.map((r) => <RideRow key={r.membership.id} ride={r} />)}
              </div>
            )}
          </div>

          {/* Past */}
          {past.length > 0 && (
            <div className="mt-10">
              <h2 className="mb-4 font-display text-xl font-bold">Vergangene & stornierte Fahrten</h2>
              <div className="space-y-3 opacity-80">
                {past.slice(0, 10).map((r) => <RideRow key={r.membership.id} ride={r} />)}
              </div>
            </div>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default Dashboard;
