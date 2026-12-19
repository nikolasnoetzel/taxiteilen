// Trip page: join & pay, participants, chat, taxi companies, cancellation,
// no-show marking and dispute reporting — the heart of the product.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle, ArrowLeft, CalendarDays, Clock, Crown, Loader2,
  MapPin, Minus, Phone, PhoneCall, Plus, RotateCw, ShieldCheck, Users, UserX,
} from "lucide-react";
import { toast } from "sonner";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import GroupChat from "@/components/GroupChat";
import { RoutePath } from "@/components/RoutePath";
import { PriceBreakdown } from "@/components/PriceBreakdown";
import { PolicyNote } from "@/components/PolicyNote";
import { termsLabel, termsPath } from "@/lib/terms-pages";
import { FlightLine, MyFlightCard } from "@/components/FlightStatus";
import { SeatConfirmation, type SeatPhase } from "@/components/SeatConfirmation";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { useRidePhones } from "@/hooks/use-account";
import { useMinDelay } from "@/hooks/use-min-delay";
import { useProfile } from "@/hooks/use-profile";
import { useRideDetail } from "@/hooks/use-rides";
import { useRoutes, useRouteTaxiCompanies } from "@/hooks/use-routes";
import { api, ApiRequestError } from "@/lib/api";
import { PHONE_VISIBLE_HOURS_AFTER, phoneVisibility } from "@/lib/account";
import { formatPersonalPhone, publicName } from "@/lib/konto";
import { requestTermsConsent } from "@/lib/terms-request";
import { moneyOutcome } from "@/lib/money";
import { Checkbox } from "@/components/ui/checkbox";
import { ReceiptPriceBreakdown } from "@/components/settlement/ReceiptPriceBreakdown";
import { type RideAnswer, SettlementCard } from "@/components/settlement/SettlementCard";
import { useRideSettlement, useRideSettlementExtra, useSettlementConfig } from "@/hooks/use-settlement";
import {
  RECEIPT_DUTY_LABEL,
  RIDES_ALONG_LABEL,
  FIXED_PAYOUT_RELEASE_TEXT,
  expectedPayoutAt,
  isSettledPayment,
  noShowDialogText,
  receiptLateCancelText,
  receiptPastBookingText,
  receiptPrice,
  receiptTermsOf,
  settledMoneyText,
  settlementBadge,
} from "@/lib/settlement-view";
import { riderCharge } from "@/lib/pricing";
import { showFreeSeats, showTaxiOrderCard } from "@/lib/ride-visibility";
import { formatDate, formatDepartureLong, formatEuro, formatPhoneDisplay, formatPhoneHref, formatTime, hoursUntil } from "@/lib/format";

const statusBadge: Record<string, { label: string; cls: string }> = {
  open: { label: "Offen", cls: "bg-accent text-accent-foreground" },
  locked: { label: "Fahrt ist fix", cls: "bg-foreground text-background" },
  initiator_needed: { label: "Initiator gesucht", cls: "bg-destructive text-destructive-foreground" },
  completed: { label: "Abgeschlossen", cls: "bg-success text-success-foreground" },
  cancelled: { label: "Abgesagt", cls: "bg-muted text-muted-foreground" },
};

/** cron-payout runs every 15 min — only call a payout late after this grace period. */
const PAYOUT_GRACE_MS = 60 * 60_000;
/** Back from Checkout: "Zahlung eingegangen" stays on screen at least this long before "Du bist dabei". */
const SEAT_CONFIRM_MIN_MS = 2500;
/** Phones: the sticky bar steps aside this long after "Du bist dabei" (the booking card keeps it). */
const SEAT_CONFIRMED_BAR_MS = 6000;
/** Tab title while the ride cannot be found (the app routes otherwise keep "TaxiTeilen"). */
const MISSING_TITLE = "Fahrt nicht gefunden | TaxiTeilen";

/**
 * Not found / could not load: its own <main> with a heading, and enough
 * height that the (tall) footer does not sit right under the navbar.
 */
const RideMessage = ({ title, text, children }: { title: string; text: string; children: React.ReactNode }) => (
  <main className="container flex min-h-[50vh] flex-1 flex-col items-center justify-center gap-4 py-16 text-center md:py-24">
    <h1 className="text-2xl font-bold md:text-3xl">{title}</h1>
    <p className="max-w-sm text-muted-foreground">{text}</p>
    <div className="flex w-full max-w-xs flex-col gap-3 sm:w-auto sm:max-w-none sm:flex-row">{children}</div>
  </main>
);

/** Mail links "Hat die Fahrt stattgefunden?" (settlementUrl in emails.ts) preselect the answer. */
const RIDE_ANSWER_PARAM: Record<string, RideAnswer> = { ja: "yes", nein: "no", "nicht-dabei": "not_there" };

const RideDetail = () => {
  const { id } = useParams<{ id: string }>();
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data: detail, isLoading, isError, isFetching, refetch } = useRideDetail(id);
  const { data: routes } = useRoutes();
  const route = useMemo(
    () => routes?.find((r) => r.id === detail?.group.route_id),
    [routes, detail]
  );
  const { data: taxiCompanies } = useRouteTaxiCompanies(route?.id);

  const [persons, setPersons] = useState(1);
  const [busy, setBusy] = useState(false);
  const [disputeReason, setDisputeReason] = useState("");
  // Re-renders the page when the cancel dialog opens (or its text went stale),
  // so the 24-h text is decided by the clock at that moment, not at the last render.
  const [, setCancelDialogTick] = useState(0);

  // Mobile sticky action bar: it is only shown while the in-page primary
  // button (join card / pending payment) — or, back from Checkout, the seat
  // confirmation in the booking card — is out of view, so nothing appears
  // twice. null = not measured yet (bar stays hidden).
  const [ctaEl, setCtaEl] = useState<HTMLDivElement | null>(null);
  const [ctaInView, setCtaInView] = useState<boolean | null>(null);
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    if (!ctaEl || typeof IntersectionObserver === "undefined") {
      setCtaInView(null);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setCtaInView(entry.isIntersecting),
      // Areas covered by the sticky navbar (top) and the bar itself (bottom) don't count as visible.
      { rootMargin: "-64px 0px -96px 0px" }
    );
    observer.observe(ctaEl);
    return () => observer.disconnect();
  }, [ctaEl]);

  // Back from Checkout: Stripe has the money, but only the webhook activates
  // the seat. Until then the page polls and never offers "Jetzt bezahlen" again.
  // Read on the first render, not in the effect below: with the ride already
  // in the cache, the pay button would otherwise show for a frame.
  const [checkoutReturned] = useState(() => params.get("payment") === "success");
  const [awaitingSeat, setAwaitingSeat] = useState(checkoutReturned);
  const pollUntil = useRef(0);

  // Checkout redirect feedback. A successful payment is shown in the booking
  // card (and the sticky bar on phones), not as a toast.
  useEffect(() => {
    const payment = params.get("payment");
    if (payment === "success") {
      pollUntil.current = Date.now() + 20_000;
      queryClient.invalidateQueries({ queryKey: ["ride-detail", id] });
    } else if (payment === "cancelled") {
      toast.info("Zahlung abgebrochen. Dein Platz bleibt noch kurze Zeit reserviert, du kannst die Zahlung direkt erneut starten.");
    }
    if (payment) {
      params.delete("payment");
      setParams(params, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const myStatus = detail?.myMembership?.status;
  const seatActive = myStatus === "active";
  // Seat left the pending state (activated, or expired → auto-refund): nothing left to wait for
  const seatSettled = Boolean(myStatus && myStatus !== "pending_payment");

  // Poll every 2 s (max. ~20 s) until the webhook has activated the seat;
  // a later activation still arrives through the realtime subscription.
  useEffect(() => {
    if (!awaitingSeat || seatSettled) return;
    const timer = window.setInterval(() => {
      if (Date.now() >= pollUntil.current) {
        window.clearInterval(timer);
        setAwaitingSeat(false);
        return;
      }
      // cancelRefetch: false — on a slow connection the ride query takes longer
      // than 2 s; cancelling it every tick would mean it never finishes.
      queryClient.invalidateQueries({ queryKey: ["ride-detail", id] }, { cancelRefetch: false });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [awaitingSeat, seatSettled, id, queryClient]);

  // What the return looks like. Only the presentation waits: polling above is
  // as fast as ever, but a webhook that answers within a second made "Du bist
  // dabei" feel abrupt. So "Zahlung eingegangen" stays on screen for at least
  // SEAT_CONFIRM_MIN_MS, counted from when it first shows (the page has
  // loaded), not from the activation; an activation that takes longer shows
  // at once. A seat that settles another way (expired → refunded) never
  // reaches "confirmed": the card then shows what happened to the booking.
  const confirmationOnScreen =
    checkoutReturned && Boolean(routes) && (myStatus === "pending_payment" || myStatus === "active");
  const seatConfirmedShown = useMinDelay(seatActive, confirmationOnScreen, SEAT_CONFIRM_MIN_MS);
  const checkoutPhase: SeatPhase | null = !checkoutReturned
    ? null
    : myStatus === "active"
      ? seatConfirmedShown ? "confirmed" : "confirming"
      : myStatus === "pending_payment"
        ? awaitingSeat ? "confirming" : "slow"
        : null;
  const [confirmedBarDone, setConfirmedBarDone] = useState(false);
  useEffect(() => {
    if (checkoutPhase !== "confirmed") return;
    const timer = window.setTimeout(() => setConfirmedBarDone(true), SEAT_CONFIRMED_BAR_MS);
    return () => window.clearTimeout(timer);
  }, [checkoutPhase]);

  // Payout card (initiator, departed, not paid out yet): cron-payout skips
  // groups with an open dispute. RLS "Members view group disputes" lets the
  // initiator (always an active member) read them. The key sits under
  // ["ride-detail", id], so every refresh of the ride refreshes it too.
  const { data: profile } = useProfile();
  const watchPayout = Boolean(
    user && detail &&
    detail.group.initiator_id === user.id &&
    detail.group.status === "locked" &&
    new Date(detail.group.departure_at).getTime() < Date.now()
  );
  const { data: openDisputes, isPending: disputesPending } = useQuery({
    queryKey: ["ride-detail", id, "open-disputes", user?.id],
    enabled: watchPayout,
    queryFn: async () => {
      const { count, error } = await supabase
        .from("disputes")
        .select("id", { count: "exact", head: true })
        .eq("ride_group_id", id!)
        .eq("status", "open");
      if (error) throw error;
      return count ?? 0;
    },
  });

  // Phone numbers of the group (Mein Konto → Handynummer): only confirmed
  // members, from 24 h before to 6 h after departure. get_ride_phones is the
  // gate; the local check only saves the request outside that window.
  const phonesVisible = Boolean(
    detail && user &&
    phoneVisibility({
      departureAt: detail.group.departure_at,
      rideStatus: detail.group.status,
      viewerStatus: detail.myMembership?.status,
    }) === "visible"
  );
  const { data: groupPhones } = useRidePhones(id, phonesVisible);
  const phoneByUser = new Map(phonesVisible ? (groupPhones ?? []).map((p) => [p.user_id, p.phone]) : []);

  // Receipt settlement (settlement_model = 'receipt', spec F): nothing below
  // runs or renders for fixed-price rides.
  const receiptRide = detail?.group.settlement_model === "receipt";
  const { data: settlementView } = useRideSettlement(id, receiptRide);
  const { data: settlementExtra } = useRideSettlementExtra(id, receiptRide);
  // D2: the "bis zu" advance sentence for the initiator only when the server says so
  const { data: settlementConfig } = useSettlementConfig(receiptRide);
  const [takeoverDuty, setTakeoverDuty] = useState(false);
  const [takeoverRidesAlong, setTakeoverRidesAlong] = useState(false);
  const location = useLocation();
  // Mail links (?beleg=1, ?fahrt=ja|nein|nicht-dabei) and Dashboard to-dos (#abrechnung) open the card.
  const wantsReceipt = params.get("beleg") === "1" || params.has("fahrt") || location.hash === "#abrechnung";
  const presetRideAnswer = RIDE_ANSWER_PARAM[params.get("fahrt") ?? ""] ?? null;
  const receiptScrolled = useRef(false);
  useEffect(() => {
    if (!wantsReceipt || receiptScrolled.current || !settlementView || settlementView.model !== "receipt") return;
    const el = document.getElementById("abrechnung");
    if (!el) return;
    receiptScrolled.current = true;
    el.scrollIntoView({ block: "start" });
  }, [wantsReceipt, settlementView]);

  // A failed request is not a missing ride: only "missing" says the ride does
  // not exist. (A failed refresh keeps the ride on screen: detail stays set.)
  const loadState: "loading" | "error" | "missing" | "ready" =
    isLoading || !routes ? "loading"
    : detail && route ? "ready"
    : !detail && isError ? "error"
    : "missing";

  useEffect(() => {
    if (loadState !== "missing") return;
    const previous = document.title;
    document.title = MISSING_TITLE;
    // DocumentHead sets the next page's title after this cleanup
    return () => {
      document.title = previous;
    };
  }, [loadState]);

  if (loadState === "loading") {
    return (
      <div className="min-h-screen flex flex-col">
        <Navbar />
        <main className="flex flex-1 items-center justify-center text-muted-foreground" aria-busy="true">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Fahrt wird geladen …
        </main>
      </div>
    );
  }

  if (loadState === "error") {
    return (
      <div className="min-h-screen flex flex-col">
        <Navbar />
        <RideMessage
          title="Fahrt konnte nicht geladen werden"
          text="Gerade klappt die Verbindung nicht. Prüf dein Netz und versuch es noch einmal."
        >
          <Button className="w-full sm:w-auto" onClick={() => void refetch()} disabled={isFetching}>
            {isFetching ? <Loader2 className="animate-spin" /> : <RotateCw />} Erneut versuchen
          </Button>
          <Button variant="outline" className="w-full sm:w-auto" asChild>
            <Link to="/suche">Zur Suche</Link>
          </Button>
        </RideMessage>
        <Footer />
      </div>
    );
  }

  if (loadState === "missing" || !detail || !route) {
    return (
      <div className="min-h-screen flex flex-col">
        <Navbar />
        <RideMessage
          title="Fahrt nicht gefunden"
          text="Diese Fahrt gibt es nicht (mehr), oder der Link ist unvollständig."
        >
          <Button className="w-full sm:w-auto" asChild>
            <Link to="/suche">Zur Suche</Link>
          </Button>
        </RideMessage>
        <Footer />
      </div>
    );
  }

  const { group, members, seatsTaken, myMembership, myPayment, payoutCents } = detail;
  const from = group.direction === "to_hub" ? route.city.name : route.hub.name;
  const to = group.direction === "to_hub" ? route.hub.name : route.city.name;
  const seatsLeft = Math.max(group.seats_total - seatsTaken, 0);
  const fixedBadge = statusBadge[group.status] ?? statusBadge.open;

  const isInitiator = user?.id === group.initiator_id;
  const isActiveMember = Boolean(myMembership && ["active", "pending_payment"].includes(myMembership.status));
  const departed = new Date(group.departure_at).getTime() < Date.now();
  const receiptTerms = receiptRide ? receiptTermsOf(group) : null;
  const receiptView = settlementView && settlementView.model === "receipt" ? settlementView : null;
  const initiatorMember = members.find((m) => m.role === "initiator");
  // Other members see the public form of a name (Mein Konto: "Anna S.")
  const initiatorName = publicName(initiatorMember?.profile?.full_name) ?? "Der Initiator";
  const initiatorNameMid = publicName(initiatorMember?.profile?.full_name) ?? "der Initiator";
  // After departure the header says where the settlement stands (F.9)
  const receiptBadgeLabel = receiptRide && departed ? settlementBadge(receiptView?.status) : null;
  const badge = receiptBadgeLabel
    ? { label: receiptBadgeLabel, cls: receiptBadgeLabel === "Abgerechnet" ? statusBadge.completed.cls : statusBadge.locked.cls }
    : fixedBadge;
  const ownPersons = myMembership?.num_persons ?? 1;
  const showSettlementCard = Boolean(
    receiptRide && receiptTerms && receiptView?.status && receiptView.status !== "void" &&
      (receiptView.is_initiator || (receiptView.my && departed)),
  );
  const receiptUploadDue = Boolean(
    receiptRide && isInitiator && departed && receiptView?.initiator?.next_action === "upload_receipt",
  );
  const joinable =
    !departed && ["open", "locked"].includes(group.status) && seatsLeft > 0 && !isActiveMember && hoursUntil(group.departure_at) > 1;
  const isPaid = myPayment?.status === "paid" || myPayment?.status === "transferred";
  // Just back from a successful Checkout: the seat is confirmed by the webhook, not paid again
  const confirmingSeat = checkoutReturned && myMembership?.status === "pending_payment";
  const needsPayment =
    isActiveMember && !isInitiator && !isPaid && myMembership?.status === "pending_payment" && !confirmingSeat;
  // Back from Checkout: the booking card's status (and, on phones, the sticky bar while the card is out of view)
  const seatPhase = isActiveMember && !isInitiator ? checkoutPhase : null;
  const freeCancel = hoursUntil(group.departure_at) >= 24;
  const stickyAction: "login" | "join" | "pay" | "status" | "receipt" | null =
    joinable ? (user ? "join" : "login") : needsPayment ? "pay" : seatPhase ? "status" : receiptUploadDue ? "receipt" : null;
  // The confirmation steps aside a few seconds after "Du bist dabei" (the booking card keeps it)
  const stickyBarDone = stickyAction === "status" && seatPhase === "confirmed" && confirmedBarDone;
  const authHref = `/auth?redirect=${encodeURIComponent(`/fahrt/${group.id}`)}`;
  const onboardingHref = `/stripe-onboarding?next=${encodeURIComponent(`/fahrt/${group.id}`)}`;
  // Flight data is shared with active members (incl. the initiator) — everyone else only sees their own
  const canSeeFlights = isInitiator || myMembership?.status === "active";
  // Same rule as open-dispute: the initiator, or riders who were on board, marked no-show or cancelled late
  const canReport =
    departed && group.status !== "completed" &&
    (isInitiator || ["active", "no_show", "cancelled_late"].includes(myMembership?.status ?? ""));

  // Cancel dialog, from the payment row like cancel-membership decides: only
  // charged money is refunded (P1) or retained (P2). Read at call time:
  // hoursUntil() reads the clock.
  const cancelDialogTextNow = (): string => {
    const outcome = myMembership ? moneyOutcome(myMembership.status, myPayment) : "none";
    // "Nothing charged" only for a reserved seat whose checkout has not
    // completed. An active rider seat was always paid: no payment row there
    // means the read failed, never that it is free. Right after a completed
    // Checkout (confirmingSeat) the row may still read "not paid" although the
    // card was charged. Both keep the P1/P2 text (never a promise we can't keep).
    if (outcome === "none" && myMembership?.status === "pending_payment" && !confirmingSeat) {
      return "Deine Zahlung ist noch nicht abgeschlossen, dir wird nichts berechnet.";
    }
    if (outcome === "refunded") return "Deine Zahlung wurde dir bereits erstattet, dir wird nichts mehr berechnet.";
    // 'kept' on a live seat: a late cancel whose retain step already ran (P2 stays P2)
    if (outcome !== "kept" && hoursUntil(group.departure_at) >= 24) return "Du bekommst den vollen Betrag zurückerstattet.";
    if (receiptRide) return receiptLateCancelText(receiptTerms, myMembership?.num_persons ?? 1);
    return "Achtung: Weniger als 24 Stunden bis zur Abfahrt. Der Betrag wird einbehalten und geht an den Initiator.";
  };
  const cancelDialogText = cancelDialogTextNow();

  // Rider's earlier booking (cancelled / no-show / expired): what happened, then what happened to the money
  const pastBookingText = (() => {
    if (!myMembership) return null;
    const amount = myPayment ? formatEuro(myPayment.amount_cents) : "";
    const what =
      myMembership.status === "cancelled_late"
        ? "Du hast weniger als 24 Stunden vor Abfahrt storniert."
        : myMembership.status === "no_show"
          ? "Du wurdest als nicht erschienen markiert."
          : myMembership.status === "expired"
            ? "Deine Reservierung ist abgelaufen."
            : myMembership.role === "initiator"
              ? "Du hast die Fahrt abgesagt."
              : group.status === "cancelled"
                ? "Die Fahrt wurde abgesagt."
                : "Du hast deine Buchung storniert.";
    // Receipt rides: late cancel / no-show pay the share after the receipt (F.9)
    const receiptMoney = receiptRide ? receiptPastBookingText(myMembership.status, myPayment, receiptView?.my?.topup) : null;
    if (receiptMoney) return `${what} ${receiptMoney}`;
    const outcome = moneyOutcome(myMembership.status, myPayment);
    const money =
      outcome === "refunded"
        ? `${amount} wurden dir erstattet. Die Gutschrift auf deiner Karte dauert je nach Bank 5–10 Werktage.`
        : outcome === "kept"
          ? ["cancelled_late", "no_show"].includes(myMembership.status)
            ? `Laut Stornoregeln wurden ${amount} einbehalten.${
                myMembership.status === "no_show" && canReport ? " Falls das nicht stimmt, melde unten ein Problem." : ""
              }`
            : `${amount} wurden einbehalten.`
          : outcome === "processing"
            ? `Deine Zahlung über ${amount} wird gerade verbucht.`
            : "Es wurde nichts abgebucht.";
    return `${what} ${money}`;
  })();

  // Initiator payout after departure — never promise a date that has passed
  const payoutDueMs = new Date(group.payout_due_at).getTime();
  const connectIncomplete = profile ? !profile.stripe_connect_onboarding_complete : false;
  // "loading": don't flash a date promise before we know whether a problem was reported
  const payoutState: "done" | "loading" | "paused" | "connect" | "review" | "running" | "scheduled" =
    group.status === "completed" ? "done"
    : watchPayout && disputesPending ? "loading"
    : (openDisputes ?? 0) > 0 ? "paused"
    : connectIncomplete ? "connect"
    : Date.now() > payoutDueMs + PAYOUT_GRACE_MS ? "review"
    : Date.now() > payoutDueMs ? "running"
    : "scheduled";

  const run = async (fn: () => Promise<unknown>, successMsg?: string) => {
    setBusy(true);
    try {
      await fn();
      // Keep the button busy until fresh data is in, so nobody sees (and
      // clicks) the stale "Stornieren" state right after a successful action.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ride-detail", id] }),
        queryClient.invalidateQueries({ queryKey: ["my-rides"] }),
      ]);
      if (successMsg) toast.success(successMsg);
    } catch (err) {
      // New terms in force (H.3, receipt rides only): TermsGate asks again
      if (err instanceof ApiRequestError && err.code === "terms_update_required") {
        queryClient.invalidateQueries({ queryKey: ["terms-accepted"] });
        requestTermsConsent();
      }
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const join = () =>
    run(async () => {
      const { url } = await api.joinRide(group.id, persons);
      window.location.href = url;
    });

  const card = "rounded-2xl border border-border/70 bg-card p-5 shadow-lift sm:p-6";

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />

      <main className="flex-1">
        <div className="container max-w-5xl pt-5 pb-8 sm:py-8 md:py-12">
          {/* py-3 + negative top margin: 44px tap target, same visual position */}
          <Link to="/suche" className="-mt-3 mb-1 inline-flex items-center gap-1.5 py-3 text-sm text-muted-foreground hover:text-foreground transition-colors sm:mb-3">
            <ArrowLeft className="h-4 w-4" /> Alle Fahrten
          </Link>

          {/* Header */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className={`${card} md:p-8`}>
            <h1 className="sr-only">Fahrt von {from} nach {to}</h1>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${badge.cls}`}>{badge.label}</span>
              {isInitiator && (
                <span className="flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-xs font-bold">
                  <Crown className="h-3 w-3" /> Deine Fahrt
                </span>
              )}
            </div>
            <RoutePath from={from} to={to} stacked />
            <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <CalendarDays className="h-4 w-4 shrink-0" /> {formatDate(group.departure_at)}
              </span>
              <span className="flex items-center gap-1.5">
                <Clock className="h-4 w-4 shrink-0" /> {formatTime(group.departure_at)} Uhr · ~{route.duration_min} Min
              </span>
              <span className="flex items-center gap-1.5">
                <Users className="h-4 w-4 shrink-0" />
                {seatsTaken}/{group.seats_total} Plätze belegt
              </span>
              {group.meeting_point && (
                <span className="flex min-w-0 items-start gap-1.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words">{group.meeting_point}</span>
                </span>
              )}
            </div>
          </motion.div>

          {/* Takeover banner */}
          {group.status === "initiator_needed" && (
            <div className={`${card} mt-5 border-destructive/40 bg-destructive/5`}>
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">Der Initiator hat abgesagt. Die Fahrt braucht dich.</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Übernimm die Fahrt: Du bestellst das Taxi, zahlst den Fahrer und
                    erhältst die Anteile aller Mitfahrer. Dein eigener Beitrag wird
                    dir zurückerstattet. Übernimmt niemand
                    {group.takeover_deadline ? ` bis ${formatTime(group.takeover_deadline)} Uhr` : ""}, wird die
                    Fahrt aufgelöst und alle erhalten ihr Geld zurück.
                  </p>
                  {myMembership?.status === "active" && myMembership.role === "rider" && (
                    <label htmlFor="takeover-rides-along" className="mt-3 flex min-h-11 cursor-pointer items-start gap-3 text-sm font-semibold">
                      <Checkbox
                        id="takeover-rides-along"
                        className="mt-0.5 h-5 w-5"
                        checked={takeoverRidesAlong}
                        onCheckedChange={(v) => setTakeoverRidesAlong(v === true)}
                      />
                      <span>{RIDES_ALONG_LABEL}</span>
                    </label>
                  )}
                  {myMembership?.status === "active" && myMembership.role === "rider" && receiptRide && (
                    <label htmlFor="takeover-duty" className="mt-3 flex min-h-11 cursor-pointer items-start gap-3 text-sm font-semibold">
                      <Checkbox
                        id="takeover-duty"
                        className="mt-0.5 h-5 w-5"
                        checked={takeoverDuty}
                        onCheckedChange={(v) => setTakeoverDuty(v === true)}
                      />
                      <span>{RECEIPT_DUTY_LABEL}</span>
                    </label>
                  )}
                  {myMembership?.status === "active" && myMembership.role === "rider" && (
                    <Button
                      className="mt-3"
                      disabled={busy || !takeoverRidesAlong || (receiptRide && !takeoverDuty)}
                      onClick={() =>
                        run(
                          () =>
                            receiptRide
                              ? api.takeoverInitiator(group.id, { rides_along: true, receipt_duty_accepted: true })
                              : api.takeoverInitiator(group.id, { rides_along: true }),
                          "Du bist jetzt Initiator dieser Fahrt!",
                        )
                      }
                    >
                      Fahrt übernehmen
                    </Button>
                  )}
                  {myMembership?.status === "active" && myMembership.role === "rider" && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Zum Übernehmen brauchst du ein Auszahlungskonto:{" "}
                      <Link
                        to={`/stripe-onboarding?next=${encodeURIComponent(`/fahrt/${group.id}`)}`}
                        className="font-semibold text-foreground underline underline-offset-2"
                      >
                        jetzt in 3 Minuten einrichten
                      </Link>.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
            {/* Left column */}
            <div className="min-w-0 space-y-5">
              {/* Logged-out visitor from the receipt reminder mail (?beleg=1) */}
              {wantsReceipt && !user && receiptRide && (
                <div className={card}>
                  <p className="text-sm font-semibold">Melde dich an, um den Beleg hochzuladen.</p>
                  <Button className="mt-3 w-full sm:w-auto" asChild>
                    <Link to={`/auth?redirect=${encodeURIComponent(`/fahrt/${group.id}?beleg=1`)}`}>Anmelden</Link>
                  </Button>
                </div>
              )}
              {/* Receipt settlement (F.4 to F.6): first on phones once the ride has left */}
              {showSettlementCard && departed && receiptView && receiptTerms && (
                <div ref={stickyAction === "receipt" ? setCtaEl : undefined}>
                  <SettlementCard
                    rideId={group.id}
                    view={receiptView}
                    extra={settlementExtra}
                    terms={receiptTerms}
                    initiatorName={initiatorName}
                    departureAt={group.departure_at}
                    durationMin={route.duration_min}
                    otherPersons={Math.max(seatsTaken - ownPersons, 0)}
                    fareLowCents={(group.direction === "to_hub" ? route.fare_low_to_hub_cents : route.fare_low_from_hub_cents) ?? null}
                    connectReady={profile ? profile.stripe_connect_onboarding_complete : undefined}
                    presetRideAnswer={presetRideAnswer}
                    topupAdvanceEnabled={settlementConfig?.topupAdvanceEnabled === true}
                    onChanged={() => {
                      queryClient.invalidateQueries({ queryKey: ["ride-settlement", group.id] });
                      queryClient.invalidateQueries({ queryKey: ["ride-settlement-extra", group.id] });
                      queryClient.invalidateQueries({ queryKey: ["ride-detail", id] });
                    }}
                  />
                </div>
              )}
              {/* Participants */}
              <div className={card}>
                <h2 className={`font-display text-lg font-bold ${phoneByUser.size > 0 ? "mb-1" : "mb-4"}`}>Mitfahrende</h2>
                {phoneByUser.size > 0 && (
                  <p className="mb-4 text-sm text-muted-foreground">
                    Handynummern für den Treffpunkt. Sie sind bis {PHONE_VISIBLE_HOURS_AFTER} Stunden nach der Abfahrt sichtbar.
                  </p>
                )}
                <ul className="space-y-3">
                  {members.map((m) => {
                    // First name + initial of the last name (Mein Konto → Persönliches)
                    const name = publicName(m.profile?.full_name) ?? (m.role === "initiator" ? "Initiator:in" : "Mitfahrer:in");
                    const phone = m.user_id === user?.id ? undefined : phoneByUser.get(m.user_id);
                    return (
                    <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:flex-nowrap">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary font-display text-sm font-bold">
                        {Array.from(name)[0]?.toUpperCase()}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="truncate text-sm font-semibold">
                          {name}
                          {m.user_id === user?.id && " (du)"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {m.role === "initiator" ? "Initiator · bestellt das Taxi" : `${m.num_persons} ${m.num_persons === 1 ? "Person" : "Personen"}`}
                          {m.status === "pending_payment" &&
                            // Own seat right after Checkout: paid, only the confirmation is pending
                            (m.user_id === user?.id && checkoutReturned ? " · wird bestätigt" : " · Zahlung ausstehend")}
                        </p>
                        {group.direction === "from_hub" && (canSeeFlights || m.user_id === user?.id) && (
                          <FlightLine flight={m} />
                        )}
                        {phone && (
                          // min-h-11 + negative margin: 44px tap target, compact line
                          <a
                            href={`tel:${phone}`}
                            aria-label={`${name} anrufen: ${formatPersonalPhone(phone)}`}
                            className="-my-2.5 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold underline underline-offset-4"
                          >
                            <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden /> {formatPersonalPhone(phone)}
                          </a>
                        )}
                      </div>
                      {m.role === "initiator" && <Crown className="h-4 w-4 text-accent-foreground/60" />}
                      {isInitiator && departed && m.role === "rider" && m.status === "active" &&
                        new Date(group.payout_due_at).getTime() > Date.now() && (
                        <>
                        {/* Phones: the action moves to its own line below the name */}
                        <span aria-hidden="true" className="basis-full sm:hidden" />
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button variant="ghost" size="sm" className="ml-9 h-10 text-destructive sm:ml-0 sm:h-9">
                              <UserX /> Als nicht erschienen markieren
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Als „nicht erschienen" markieren?</AlertDialogTitle>
                              <AlertDialogDescription>
                                {receiptRide ? (
                                  <>
                                    {noShowDialogText(publicName(m.profile?.full_name))} Die Person wird informiert und kann
                                    widersprechen.
                                  </>
                                ) : (
                                  <>
                                    Der Beitrag von {publicName(m.profile?.full_name) ?? "dieser Person"} wird einbehalten
                                    und dir ausgezahlt. Die Person wird informiert und kann widersprechen.
                                  </>
                                )}
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Abbrechen</AlertDialogCancel>
                              <AlertDialogAction onClick={() => run(() => api.markNoShow(group.id, m.user_id), "No-Show vermerkt.")}>
                                Markieren
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                        </>
                      )}
                    </li>
                    );
                  })}
                  {showFreeSeats({ status: group.status, departureAt: group.departure_at, seatsLeft }) && (
                    <li className="flex items-center gap-3 text-muted-foreground">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-border">
                        <Plus className="h-4 w-4" />
                      </span>
                      <p className="text-sm">
                        {seatsLeft} {seatsLeft === 1 ? "freier Platz" : "freie Plätze"}
                      </p>
                    </li>
                  )}
                </ul>
              </div>

              {/* Own flight (airport pickups): the group sees the number; MyFlightCard only promises
                  delay e-mails while flight monitoring is on */}
              {group.direction === "from_hub" && myMembership?.status === "active" && !departed &&
                ["open", "locked", "initiator_needed"].includes(group.status) && (
                <MyFlightCard
                  groupId={group.id}
                  current={myMembership.flight_number ?? null}
                  className={card}
                />
              )}

              {/* Taxi companies (visible to members; the initiator orders) */}
              {showTaxiOrderCard({
                status: group.status,
                departureAt: group.departure_at,
                activeMember: isActiveMember,
                hasCompanies: (taxiCompanies?.length ?? 0) > 0,
              }) && (
                <div className={card}>
                  <h2 className="mb-1 font-display text-lg font-bold">Taxi bestellen</h2>
                  <p className="mb-4 text-sm text-muted-foreground">
                    {isInitiator
                      ? "Ruf am besten 1–2 Tage vorher an und nenne Abfahrtszeit und Treffpunkt."
                      : "Diese Zentralen empfehlen wir. Der Initiator übernimmt die Bestellung."}
                  </p>
                  <ul className="space-y-3">
                    {taxiCompanies!.map((c) => (
                      <li
                        key={c.id}
                        className="flex flex-col gap-3 rounded-xl border border-border p-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 sm:flex-1">
                          <p className="break-words text-sm font-semibold">{c.name}</p>
                          {c.description && <p className="line-clamp-2 text-xs text-muted-foreground">{c.description}</p>}
                        </div>
                        {/* Phones: full-width 44px call button; from sm the compact pill as before */}
                        <Button variant="outline" className="w-full sm:h-9 sm:w-auto sm:px-4 sm:text-[13px] sm:leading-normal" asChild>
                          <a
                            href={formatPhoneHref(c.phone)}
                            aria-label={`${c.name} anrufen: ${formatPhoneDisplay(c.phone)}`}
                          >
                            <PhoneCall /> {formatPhoneDisplay(c.phone)}
                          </a>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Chat */}
              {isActiveMember && myMembership?.status === "active" && (
                <GroupChat rideGroupId={group.id} routeName={`${from} → ${to}`} />
              )}
            </div>

            {/* Right column: join / my status */}
            <div className="min-w-0 space-y-5">
              {joinable && (
                <div className={`${card} lg:sticky lg:top-20`}>
                  <h2 className="mb-4 font-display text-lg font-bold">Mitfahren</h2>
                  <div className="mb-4 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-semibold">Personen</p>
                      <p className="text-xs text-muted-foreground">max. {seatsLeft} frei</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        aria-label="Eine Person weniger"
                        className="flex h-11 w-11 items-center justify-center rounded-full border border-border hover:border-foreground transition-colors disabled:opacity-40 sm:h-9 sm:w-9"
                        onClick={() => setPersons(Math.max(1, persons - 1))}
                        disabled={persons <= 1}
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-6 text-center font-display text-lg font-bold" aria-live="polite">{persons}</span>
                      <button
                        type="button"
                        aria-label="Eine Person mehr"
                        className="flex h-11 w-11 items-center justify-center rounded-full border border-border hover:border-foreground transition-colors disabled:opacity-40 sm:h-9 sm:w-9"
                        onClick={() => setPersons(Math.min(seatsLeft, persons + 1))}
                        disabled={persons >= seatsLeft}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {receiptTerms ? (
                    <ReceiptPriceBreakdown
                      terms={receiptTerms}
                      persons={persons}
                      initiatorName={initiatorNameMid}
                      quotedFareCents={group.quoted_fare_cents}
                      fareRange={{ lowCents: group.fare_range_low_cents, highCents: group.fare_range_high_cents }}
                    />
                  ) : (
                    <PriceBreakdown seatPriceCents={group.seat_price_cents} numPersons={persons} />
                  )}
                  {/* Only the button itself is observed: the sticky bar shows as soon as it is off screen */}
                  <div ref={setCtaEl} className="mt-5">
                    {user ? (
                      <Button size="lg" className="w-full" onClick={join} disabled={busy}>
                        {busy ? <Loader2 className="animate-spin" /> : null}
                        {/* AGB § 4 Abs. 5: the button only leads to the Stripe payment window */}
                        {receiptTerms ? "Weiter zur Zahlung" : "Platz sichern & bezahlen"}
                      </Button>
                    ) : (
                      <Button size="lg" className="w-full" asChild>
                        <Link to={authHref}>Anmelden & mitfahren</Link>
                      </Button>
                    )}
                  </div>
                  {!user && (
                    <p className="mt-2 text-center text-xs text-muted-foreground">
                      Kostenlos registrieren oder anmelden, danach geht's hier direkt weiter zur Zahlung.
                    </p>
                  )}
                  <div className="mt-4">
                    <PolicyNote departureAt={group.departure_at} receipt={receiptRide} terms={receiptTerms} persons={persons} />
                  </div>
                  {/* AGB § 15 Abs. 2: the version of the ride, named before the booking */}
                  {receiptRide && (
                    <p className="mt-3 text-xs text-muted-foreground" data-testid="ride-terms">
                      Für diese Fahrt gelten unsere{" "}
                      <Link
                        to={termsPath(group.terms_version)}
                        target="_blank"
                        className="font-semibold text-foreground underline underline-offset-2"
                      >
                        {termsLabel(group.terms_version)}
                      </Link>
                      .
                    </p>
                  )}
                </div>
              )}

              {/* Past booking (cancelled / no-show / expired) — the money status comes from the payment row */}
              {myMembership && !isActiveMember && !isInitiator && pastBookingText &&
                ["cancelled_free", "cancelled_late", "no_show", "expired"].includes(myMembership.status) && (
                <div className={card}>
                  <h2 className="mb-2 font-display text-lg font-bold">Deine letzte Buchung</h2>
                  <p className="text-sm text-muted-foreground">{pastBookingText}</p>
                </div>
              )}

              {/* My booking status */}
              {isActiveMember && !isInitiator && (
                <div className={card}>
                  <h2 className="mb-3 font-display text-lg font-bold">Deine Buchung</h2>
                  {seatPhase ? (
                    // Observed for the sticky bar; screen readers hear each step here
                    <div ref={setCtaEl} role="status">
                      <SeatConfirmation phase={seatPhase} freeCancel={freeCancel} />
                    </div>
                  ) : receiptRide && myPayment && isSettledPayment(myPayment, receiptView?.my?.topup) ? (
                    <p className="flex items-center gap-2 text-sm text-success">
                      <ShieldCheck className="h-4 w-4" /> {settledMoneyText(myPayment, receiptView?.my?.topup)}
                    </p>
                  ) : receiptRide && myMembership && myPayment && moneyOutcome(myMembership.status, myPayment) === "paid" ? (
                    <p className="flex items-center gap-2 text-sm text-success">
                      <ShieldCheck className="h-4 w-4" /> Bezahlt: {formatEuro(myPayment.amount_cents)} (inkl.{" "}
                      {formatEuro(myPayment.buffer_cents)} Puffer)
                    </p>
                  ) : myMembership && myPayment && moneyOutcome(myMembership.status, myPayment) === "paid" ? (
                    <p className="flex items-center gap-2 text-sm text-success">
                      <ShieldCheck className="h-4 w-4" /> Bezahlt: {formatEuro(myPayment.amount_cents)}
                    </p>
                  ) : myPayment?.status === "refunded" ? (
                    // e.g. a reported problem decided in the rider's favour; the seat itself stays
                    <p className="text-sm text-muted-foreground">
                      {formatEuro(myPayment.amount_cents)} wurden dir erstattet. Die Gutschrift auf deiner
                      Karte dauert je nach Bank 5–10 Werktage.
                    </p>
                  ) : myMembership?.status === "pending_payment" ? (
                    <div ref={setCtaEl} className="space-y-3">
                      <p className="text-sm text-muted-foreground">Deine Zahlung steht noch aus.</p>
                      <Button className="w-full" onClick={join} disabled={busy}>Weiter zur Zahlung</Button>
                    </div>
                  ) : null}
                  <div className="mt-4 space-y-3">
                    {!departed && receiptTerms && group.quoted_fare_cents ? (
                      <p className="text-sm">
                        Zugesagter Preis der Zentrale: {formatEuro(group.quoted_fare_cents)}.
                      </p>
                    ) : null}
                    {departed && receiptRide ? (
                      <p className="text-sm text-muted-foreground">
                        {group.status === "completed"
                          ? "Fahrt abgeschlossen. Danke fürs Teilen!"
                          : "Die Fahrt liegt hinter dir. Wie es weitergeht, siehst du unter „Abrechnung“."}
                      </p>
                    ) : departed ? (
                      <p className="text-sm text-muted-foreground">
                        {group.status === "completed"
                          ? "Fahrt abgeschlossen. Danke fürs Teilen!"
                          : "Die Fahrt liegt hinter dir. Gab es ein Problem? Melde es unten innerhalb von 48 Stunden."}
                      </p>
                    ) : seatPhase === "confirmed" && freeCancel ? null : (
                      // (After "Du bist dabei" the free-cancellation line is part of the confirmation)
                      <PolicyNote
                        departureAt={group.departure_at}
                        receipt={receiptRide}
                        terms={receiptTerms}
                        persons={myMembership?.num_persons ?? 1}
                      />
                    )}
                    {!departed && (
                      <AlertDialog onOpenChange={(open) => { if (open) setCancelDialogTick((t) => t + 1); }}>
                        <AlertDialogTrigger asChild>
                          <Button variant="outline" className="w-full" disabled={busy}>Stornieren</Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Wirklich stornieren?</AlertDialogTitle>
                            <AlertDialogDescription>{cancelDialogText}</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Zurück</AlertDialogCancel>
                            <AlertDialogAction
                              onClick={(e) => {
                                // Opened before the 24-h cutoff, confirmed after it: the text
                                // shown promised a refund that no longer applies (P2). Keep the
                                // dialog open with the current text instead of cancelling.
                                if (cancelDialogTextNow() !== cancelDialogText) {
                                  e.preventDefault();
                                  setCancelDialogTick((t) => t + 1);
                                  toast.info("Die kostenlose Stornierung ist gerade abgelaufen. Bitte lies den Hinweis noch einmal.");
                                  return;
                                }
                                run(() => api.cancelMembership(group.id), "Storniert.");
                              }}
                            >
                              Stornieren
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </div>
                </div>
              )}

              {/* Initiator payout status after departure */}
              {isInitiator && departed && !receiptRide && ["locked", "completed"].includes(group.status) && (
                <div className={card}>
                  <h2 className="mb-2 font-display text-lg font-bold">Deine Auszahlung</h2>
                  {payoutState === "loading" ? (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> Wird geladen …
                    </p>
                  ) : payoutState === "paused" || payoutState === "connect" || payoutState === "review" ? (
                    <>
                      <p className="text-sm font-semibold">
                        {payoutState === "paused"
                          ? "Auszahlung pausiert"
                          : payoutState === "connect"
                            ? "Auszahlungskonto unvollständig"
                            : "Auszahlung wird geprüft"}
                      </p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {payoutState === "paused"
                          ? "Zu dieser Fahrt wurde ein Problem gemeldet. Die Auszahlung wartet, bis wir den Fall geprüft haben. Wir melden uns per E-Mail."
                          : payoutState === "connect"
                            ? `Dein Auszahlungskonto ist nicht vollständig eingerichtet. Sobald es fertig ist, überweisen wir dir ${formatEuro(payoutCents ?? 0)} automatisch.`
                            : "Die Auszahlung verzögert sich. Wir prüfen gerade die Fahrt und melden uns per E-Mail."}
                      </p>
                      {payoutState === "connect" && (
                        <Button variant="outline" className="mt-3 w-full" asChild>
                          <Link to={onboardingHref}>Zahlungsempfang einrichten</Link>
                        </Button>
                      )}
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {payoutState === "done" ? (
                        (payoutCents ?? 0) > 0 ? (
                          <>
                            <strong className="text-foreground">{formatEuro(payoutCents ?? 0)}</strong>{" "}
                            sind an dein Auszahlungskonto bei Stripe überwiesen. {FIXED_PAYOUT_RELEASE_TEXT}
                          </>
                        ) : (
                          "Für diese Fahrt gab es nichts auszuzahlen."
                        )
                      ) : payoutState === "running" ? (
                        <>
                          <strong className="text-foreground">{formatEuro(payoutCents ?? 0)}</strong>{" "}
                          werden gerade an dich überwiesen.
                        </>
                      ) : (
                        <>
                          {formatEuro(payoutCents ?? 0)} werden frühestens am{" "}
                          <strong className="text-foreground">
                            {new Date(group.payout_due_at).toLocaleString("de-DE", {
                              timeZone: "Europe/Berlin", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
                            })}{" "}
                            Uhr
                          </strong>{" "}
                          automatisch an dich überwiesen, wenn bis dahin niemand meldet, dass die Fahrt nicht stattgefunden hat.
                        </>
                      )}
                    </p>
                  )}
                </div>
              )}

              {/* Receipt settlement before departure: expected payout and quote (F.6 pending_ride) */}
              {showSettlementCard && !departed && receiptView && receiptTerms && (
                <SettlementCard
                  rideId={group.id}
                  view={receiptView}
                  extra={settlementExtra}
                  terms={receiptTerms}
                  initiatorName={initiatorName}
                  departureAt={group.departure_at}
                  durationMin={route.duration_min}
                  otherPersons={Math.max(seatsTaken - ownPersons, 0)}
                  fareLowCents={(group.direction === "to_hub" ? route.fare_low_to_hub_cents : route.fare_low_from_hub_cents) ?? null}
                  presetRideAnswer={presetRideAnswer}
                  topupAdvanceEnabled={settlementConfig?.topupAdvanceEnabled === true}
                  onChanged={() => {
                    queryClient.invalidateQueries({ queryKey: ["ride-settlement", group.id] });
                    queryClient.invalidateQueries({ queryKey: ["ride-detail", id] });
                  }}
                />
              )}

              {/* Initiator controls */}
              {isInitiator && ["open", "locked"].includes(group.status) && !departed && (
                <div className={card}>
                  <h2 className="mb-3 font-display text-lg font-bold">Fahrt verwalten</h2>
                  {receiptTerms ? (
                    <p className="mb-4 text-sm text-muted-foreground">
                      Nach der Fahrt erhältst du voraussichtlich{" "}
                      <strong className="text-foreground">
                        {formatEuro(expectedPayoutAt(receiptTerms, Math.max(seatsTaken - ownPersons, 0), receiptTerms.richtpreisCents))}
                      </strong>{" "}
                      (bei {formatEuro(receiptTerms.richtpreisCents)}, aktueller Stand), nach Prüfung des Belegs.
                    </p>
                  ) : (
                    <p className="mb-4 text-sm text-muted-foreground">
                      Nach der Fahrt erhältst du automatisch{" "}
                      <strong className="text-foreground">
                        {formatEuro(group.seat_price_cents * Math.max(seatsTaken - (myMembership?.num_persons ?? 1), 0))}
                      </strong>{" "}
                      (aktueller Stand), frühestens 48 Stunden nach Abfahrt.
                    </p>
                  )}
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button variant="outline" className="w-full text-destructive" disabled={busy}>
                        Fahrt absagen
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Fahrt wirklich absagen?</AlertDialogTitle>
                        <AlertDialogDescription>
                          {hoursUntil(group.departure_at) >= 24
                            ? "Deine Mitfahrer erhalten die Chance, die Fahrt zu übernehmen. Sonst wird sie aufgelöst und alle bekommen ihr Geld zurück."
                            : "Weniger als 24 Stunden vor Abfahrt: Alle Mitfahrer werden voll erstattet. Hat schon jemand bezahlt, erhältst du eine Verwarnung. Mit der dritten Verwarnung innerhalb von 12 Monaten sperren wir dein Konto."}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Zurück</AlertDialogCancel>
                        <AlertDialogAction onClick={() => run(() => api.cancelRide(group.id), "Fahrt abgesagt.")}>
                          Absagen
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              )}

              {/* Dispute (receipt rides: riders use "Stimmt etwas nicht?" in the settlement card, F.5) */}
              {canReport && (!receiptRide || isInitiator) && (
                <div className={card}>
                  <h2 className="mb-2 font-display text-lg font-bold">Gab es ein Problem?</h2>
                  <p className="mb-3 text-sm text-muted-foreground">
                    Fahrt nicht stattgefunden oder zu Unrecht als No-Show markiert?
                    Melde es innerhalb von 48 Stunden nach Abfahrt. Bis wir den Fall geprüft haben, ist die Auszahlung pausiert.
                  </p>
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button variant="outline" className="w-full">Problem melden</Button>
                    </DialogTrigger>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>Problem melden</DialogTitle>
                      </DialogHeader>
                      <Textarea
                        className="text-base md:text-sm"
                        placeholder="Was ist passiert?"
                        value={disputeReason}
                        onChange={(e) => setDisputeReason(e.target.value)}
                        rows={4}
                      />
                      <Button
                        disabled={busy || disputeReason.trim().length < 10}
                        onClick={() => run(() => api.openDispute(group.id, disputeReason), "Gemeldet. Wir prüfen den Fall.")}
                      >
                        Absenden
                      </Button>
                    </DialogContent>
                  </Dialog>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      <Footer />

      {stickyAction && (
        <>
          {/* Keeps the end of the page clear of the fixed bar on phones (also after
              the confirmation stepped aside, so the page doesn't jump) */}
          <div aria-hidden="true" className="h-[calc(4.5rem+max(1rem,env(safe-area-inset-bottom)))] lg:hidden" />
          <AnimatePresence>
            {ctaInView === false && !stickyBarDone && (
              <motion.div
                key="sticky-cta"
                // Reduced motion: a fade instead of the slide
                initial={reduceMotion ? { opacity: 0 } : { y: "100%" }}
                animate={reduceMotion ? { opacity: 1 } : { y: 0 }}
                exit={reduceMotion ? { opacity: 0 } : { y: "100%" }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="glass fixed inset-x-0 bottom-0 z-40 border-t border-border/60 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_-16px_hsl(24_10%_9%/0.18)] lg:hidden"
              >
                <div className="container flex items-center gap-3">
                  {stickyAction === "status" && seatPhase ? (
                    // Visual twin of the card's status, which is the one announced to screen readers
                    <div aria-hidden="true" className="min-w-0 flex-1">
                      <SeatConfirmation phase={seatPhase} freeCancel={freeCancel} variant="bar" />
                    </div>
                  ) : stickyAction === "receipt" ? (
                    <>
                      <p className="min-w-0 flex-1 text-sm font-semibold leading-tight">Beleg fehlt noch</p>
                      <Button
                        className="h-12 shrink-0 px-5 text-[15px]"
                        onClick={() => {
                          const el = document.getElementById("abrechnung");
                          el?.scrollIntoView({ block: "start", behavior: reduceMotion ? "auto" : "smooth" });
                          el?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
                        }}
                      >
                        Beleg fotografieren
                      </Button>
                    </>
                  ) : receiptTerms && (stickyAction === "join" || stickyAction === "login") ? (
                    <>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold leading-tight">
                          Heute {formatEuro(receiptPrice(receiptTerms, stickyAction === "join" ? persons : 1).todayCents)},{" "}
                          <span className="font-normal text-muted-foreground">
                            voraussichtlich {formatEuro(receiptPrice(receiptTerms, stickyAction === "join" ? persons : 1).expectedCents)}
                          </span>
                        </p>
                      </div>
                      {stickyAction === "join" ? (
                        <Button className="h-12 shrink-0 px-4 text-[15px]" onClick={join} disabled={busy}>
                          {busy ? <Loader2 className="animate-spin" /> : null}
                          Weiter zur Zahlung
                        </Button>
                      ) : (
                        <Button className="h-12 shrink-0 px-4 text-[15px]" asChild>
                          <Link to={authHref}>Anmelden</Link>
                        </Button>
                      )}
                    </>
                  ) : stickyAction === "pay" ? (
                    <>
                      <p className="min-w-0 flex-1 text-sm font-semibold leading-tight">Zahlung ausstehend</p>
                      <Button className="h-12 shrink-0 px-5 text-[15px]" onClick={join} disabled={busy}>
                        {busy ? <Loader2 className="animate-spin" /> : null}
                        Weiter zur Zahlung
                      </Button>
                    </>
                  ) : (
                    <>
                      <div className="shrink-0">
                        <p className="font-display text-xl font-bold leading-tight tracking-tight">
                          {formatEuro(riderCharge(group.seat_price_cents, stickyAction === "join" ? persons : 1).amount_cents)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {stickyAction === "join"
                            ? `für ${persons} ${persons === 1 ? "Person" : "Personen"}`
                            : "pro Person"}
                        </p>
                      </div>
                      {stickyAction === "join" ? (
                        <Button className="h-12 min-w-0 flex-1 px-4 text-[15px]" onClick={join} disabled={busy}>
                          {busy ? <Loader2 className="animate-spin" /> : null}
                          <span>
                            Platz sichern<span className="hidden min-[375px]:inline"> &amp; bezahlen</span>
                          </span>
                        </Button>
                      ) : (
                        <Button className="h-12 min-w-0 flex-1 px-4 text-[15px]" asChild>
                          <Link to={authHref}>Anmelden & mitfahren</Link>
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  );
};

export default RideDetail;
