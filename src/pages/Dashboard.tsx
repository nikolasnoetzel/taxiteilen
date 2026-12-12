import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, CreditCard, Crown, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { RoutePath } from "@/components/RoutePath";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useProfile } from "@/hooks/use-profile";
import { useMyRides, type MyRide } from "@/hooks/use-rides";
import { useRoutes } from "@/hooks/use-routes";
import { api, openPendingTab, rememberOnboardingReturn } from "@/lib/api";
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
  const navigate = useNavigate();
  const { data: profile } = useProfile();
  const { data: rides, isLoading } = useMyRides();
  const { data: routes } = useRoutes();
  const routeMap = new Map((routes ?? []).map((r) => [r.id, r]));

  const queryClient = useQueryClient();
  const [connectBusy, setConnectBusy] = useState(false);

  // isPending (not isLoading): also true while auth is still resolving and the
  // query is disabled, so "Einrichten" never flashes for an onboarded user
  const { data: connect, isPending: connectLoading } = useQuery({
    queryKey: ["connect-status", user?.id],
    enabled: Boolean(user),
    queryFn: api.connectStatus,
  });

  // Receipt settlement (F.8): only asked for when the user has a receipt ride,
  // so dashboards with fixed-price rides only make no extra request.
  const hasReceiptRides = (rides ?? []).some((r) => r.group.settlement_model === "receipt");
  const { data: settlementActions } = useSettlementActions(hasReceiptRides);
  const actionByRide = new Map<string, SettlementActionRow>((settlementActions ?? []).map((a) => [a.ride_group_id, a]));
  const todo = (settlementActions ?? []).filter((a) => a.action);

  if (!loading && !user) {
    navigate("/auth?redirect=/dashboard");
    return null;
  }

  /** Not set up yet: Stripe onboarding runs in this tab. */
  const startOnboarding = async () => {
    setConnectBusy(true);
    try {
      const res = await api.connectOnboarding();
      if (res.url) {
        rememberOnboardingReturn("/dashboard");
        window.location.href = res.url;
      } else {
        toast.success("Zahlungsempfang ist bereits eingerichtet.");
        queryClient.invalidateQueries({ queryKey: ["connect-status"] });
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setConnectBusy(false);
    }
  };

  /**
   * Stripe Express dashboard in a new tab. Safari/iOS only allows window.open
   * inside the tap itself, not after the awaited login-link request — so the
   * tab opens right away and is pointed at Stripe once the link is there.
   */
  const openPayouts = async () => {
    const tab = openPendingTab();
    setConnectBusy(true);
    try {
      const res = await api.connectOnboarding();
      if (res.dashboard_url) {
        if (!tab) {
          // Popup blocked: open Stripe in this tab instead
          window.location.href = res.dashboard_url;
        } else if (!tab.closed) {
          tab.location.href = res.dashboard_url;
        }
      } else if (res.url) {
        // The account needs attention again: onboarding continues in this tab
        tab?.close();
        rememberOnboardingReturn("/dashboard");
        window.location.href = res.url;
      } else {
        tab?.close();
        toast.error("Die Auszahlungsübersicht ist gerade nicht erreichbar. Bitte versuch es gleich noch einmal.");
      }
    } catch (err) {
      tab?.close();
      toast.error((err as Error).message);
    } finally {
      setConnectBusy(false);
    }
  };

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
    const chip = receipt ? chipOf(actionByRide.get(ride.group.id) ?? { chip: null, due_at: null, amount_cents: null }) : null;
    const moneyText =
      receipt && !isInitiator && ride.payment && isSettledPayment(ride.payment)
        ? settledMoneyText(ride.payment)
        : outcome === "refunded"
        ? `${amount} erstattet`
        : isInitiator
          ? null
          : outcome === "kept"
            ? `${amount} einbehalten`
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
            <p className="mt-2 text-muted-foreground">Deine Fahrten und Einstellungen.</p>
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
                          <p className="font-semibold">{label}</p>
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

          {/* Connect status */}
          <div className="mt-8 rounded-2xl border border-border/70 bg-card p-5 shadow-lift">
            {connectLoading ? (
              <p className="flex items-center gap-2.5 text-sm text-muted-foreground">
                <Loader2 className="h-5 w-5 shrink-0 animate-spin" /> Zahlungsempfang wird geprüft …
              </p>
            ) : connect?.onboarded ? (
              <div className="flex flex-wrap items-center justify-between gap-4 sm:gap-3">
                <p className="flex items-start gap-2.5 text-sm sm:items-center">
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-success" />
                  <span>
                    <strong>Zahlungsempfang aktiv.</strong>{" "}
                    <span className="text-muted-foreground">Auszahlungen laufen automatisch auf dein Konto.</span>
                  </span>
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-11 w-full sm:w-auto md:h-9"
                  onClick={openPayouts}
                  disabled={connectBusy}
                >
                  {connectBusy && <Loader2 className="animate-spin" />}
                  Auszahlungen ansehen
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-4 sm:gap-3">
                <p className="flex items-start gap-2.5 text-sm sm:items-center">
                  <CreditCard className="h-5 w-5 shrink-0 text-muted-foreground" />
                  <span>
                    <strong>Zahlungsempfang einrichten,</strong>{" "}
                    <span className="text-muted-foreground">um Fahrten anbieten zu können.</span>
                  </span>
                </p>
                <Button size="sm" className="h-11 w-full sm:w-auto md:h-9" onClick={startOnboarding} disabled={connectBusy}>
                  {connectBusy && <Loader2 className="animate-spin" />}
                  Einrichten
                </Button>
              </div>
            )}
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
