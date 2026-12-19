// "Fahrt anbieten" — the explicit ride-creation flow (v1 had none).
// Route & direction → date/time/seats → meeting point → price preview →
// Connect onboarding gate → publish.
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { CreditCard, Info, Loader2, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { RoutePath } from "@/components/RoutePath";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { useRoutes } from "@/hooks/use-routes";
import { directionalRoutes, parseDirectionalKey } from "@/lib/directions";
import type { RideDirection } from "@/integrations/supabase/types";
import { api, ApiRequestError, CREATE_RIDE_DRAFT_KEY, rememberOnboardingReturn } from "@/lib/api";
import { requestTermsConsent } from "@/lib/terms-request";
import { seatPriceCents, formatEuro } from "@/lib/pricing";
import { berlinToIso, formatDepartureShort } from "@/lib/format";
import { Checkbox } from "@/components/ui/checkbox";
import { useSettlementConfig } from "@/hooks/use-settlement";
import { routeRichtpreis, settlementTerms } from "@/lib/settlement";
import { RECEIPT_DUTY_LABEL, RIDES_ALONG_LABEL, createRideSummary } from "@/lib/settlement-view";

/**
 * Stripe onboarding leaves the app (return_url is fixed), so the form is kept
 * as a draft in sessionStorage and restored once when the page mounts again.
 * AuthContext removes it on sign-out / account switch (same key constant).
 */
const DRAFT_KEY = CREATE_RIDE_DRAFT_KEY;
const DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface RideDraft {
  routeId: string;
  direction: RideDirection;
  hubId: string;
  date: string;
  time: string;
  seats: number;
  persons: number;
  meetingPoint: string;
  /** Query string of the page the form was left from (null in older drafts) */
  search: string | null;
}

function saveDraft(draft: RideDraft) {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch {
    /* private mode: the form starts empty again */
  }
}

function discardDraft() {
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

/** Reads (does not delete) a draft; null if missing, expired or malformed. */
function readDraft(): RideDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    const isInt = (n: unknown, min: number, max: number) =>
      typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
    if (
      typeof d?.savedAt !== "number" ||
      Date.now() - d.savedAt > DRAFT_MAX_AGE_MS ||
      typeof d.routeId !== "string" ||
      (d.direction !== "to_hub" && d.direction !== "from_hub") ||
      typeof d.hubId !== "string" ||
      typeof d.date !== "string" || !/^(\d{4}-\d{2}-\d{2})?$/.test(d.date) ||
      typeof d.time !== "string" || !/^(\d{2}:\d{2})?$/.test(d.time) ||
      !isInt(d.seats, 2, 8) ||
      !isInt(d.persons, 1, d.seats - 1) ||
      typeof d.meetingPoint !== "string"
    ) {
      return null;
    }
    return {
      routeId: d.routeId,
      direction: d.direction,
      hubId: d.hubId,
      date: d.date,
      time: d.time,
      seats: d.seats,
      persons: d.persons,
      meetingPoint: d.meetingPoint.slice(0, 200),
      search: typeof d.search === "string" ? d.search : null,
    };
  } catch {
    return null;
  }
}

/**
 * −/+ stepper. Lives at module level so React keeps the buttons mounted
 * between renders (a component defined inside the page would be re-created on
 * every state change and drop keyboard/VoiceOver focus after each tap).
 * 44px round buttons on phones, the original 36px from md up.
 */
const Stepper = ({
  label, value, setValue, min, max,
}: { label: string; value: number; setValue: (n: number) => void; min: number; max: number }) => {
  const btn =
    "flex h-11 w-11 items-center justify-center rounded-full border border-border transition-colors hover:border-foreground max-md:active:bg-foreground/[0.05] disabled:opacity-40 md:h-9 md:w-9";
  return (
    <div className="flex shrink-0 items-center gap-2 md:gap-3" role="group" aria-label={label}>
      <button
        type="button"
        className={btn}
        onClick={() => setValue(Math.max(min, value - 1))}
        disabled={value <= min}
        aria-label={`${label}: weniger`}
      >
        <Minus className="h-4 w-4 md:h-3.5 md:w-3.5" />
      </button>
      <span className="w-8 text-center font-display text-lg font-bold" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        className={btn}
        onClick={() => setValue(Math.min(max, value + 1))}
        disabled={value >= max}
        aria-label={`${label}: mehr`}
      >
        <Plus className="h-4 w-4 md:h-3.5 md:w-3.5" />
      </button>
    </div>
  );
};

const CreateRide = () => {
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [params] = useSearchParams();
  const { data: routes } = useRoutes();
  const options = useMemo(() => directionalRoutes(routes ?? []), [routes]);

  const preset = parseDirectionalKey(
    params.get("route") && params.get("richtung") ? `${params.get("route")}:${params.get("richtung")}` : "",
  );
  const presetDate = params.get("datum") ?? "";
  // Draft from before a Stripe onboarding round trip. Back on the very address
  // the form was left from (browser back button), the draft is the newer state.
  // Otherwise the link's own presets win: a draft for another route or date is
  // from an older attempt and is dropped.
  const [draft] = useState(() => {
    const d = readDraft();
    if (!d) return null;
    if (d.search !== null && d.search === params.toString()) return d;
    if (preset && (preset.routeId !== d.routeId || preset.direction !== d.direction)) return null;
    if (presetDate && presetDate !== d.date) return null;
    return d;
  });
  useEffect(() => discardDraft(), []); // restore once only
  const [direction, setDirection] = useState<RideDirection>(draft?.direction ?? preset?.direction ?? "from_hub");
  const [routeId, setRouteId] = useState(draft ? draft.routeId : (preset?.routeId ?? ""));
  const [hubId, setHubId] = useState(draft?.hubId ?? "");
  const selectedKey = routeId ? `${routeId}:${direction}` : "";
  const [date, setDate] = useState(draft ? draft.date : presetDate);
  const [time, setTime] = useState(draft?.time ?? "08:00");
  const [seats, setSeats] = useState(draft?.seats ?? 4);
  const [persons, setPersons] = useState(draft?.persons ?? 1);
  const [meetingPoint, setMeetingPoint] = useState(draft?.meetingPoint ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [onboardingBusy, setOnboardingBusy] = useState(false);

  const selected = options.find((o) => o.key === selectedKey) ?? null;
  const hubs = useMemo(() => {
    const byId = new Map((routes ?? []).map((r) => [r.hub.id, r.hub]));
    return [...byId.values()].sort((a, b) => a.city_name.localeCompare(b.city_name, "de"));
  }, [routes]);
  const activeHubId = hubId || routes?.find((r) => r.id === routeId)?.hub.id || "";
  const hubRoutes = useMemo(
    () =>
      (routes ?? [])
        .filter((r) => r.hub.id === activeHubId)
        .sort((a, b) => a.city.name.localeCompare(b.city.name, "de")),
    [routes, activeHubId],
  );
  const seatPrice = selected ? seatPriceCents(selected.route.fixed_price_cents, seats) : 0;

  // Receipt settlement (spec F.3): only while the global switch is on. With it
  // off nothing below changes the form, the request or the copy.
  const { data: settlementConfig } = useSettlementConfig();
  const receiptMode = settlementConfig?.receiptModelEnabled === true;
  const queryClient = useQueryClient();
  const [receiptDuty, setReceiptDuty] = useState(false);
  // AGB § 2 Abs. 5: only someone who rides along creates a ride (create-ride checks it)
  const [ridesAlong, setRidesAlong] = useState(false);
  const receiptTerms = useMemo(() => {
    if (!receiptMode || !selected) return null;
    try {
      const rp = routeRichtpreis(selected.route, selected.direction, seats);
      // The terms the server freezes for a new ride (get_settlement_public_config)
      return settlementTerms(rp.richtpreisCents, seats, undefined, settlementConfig?.bufferPct, {
        rulesVersion: settlementConfig?.rulesVersion,
        topupMaxPct: settlementConfig?.topupMaxPct,
        topupMinCents: settlementConfig?.topupMinCents,
      });
    } catch {
      return null;
    }
  }, [receiptMode, selected, seats, settlementConfig]);
  const directionPrice = (r: (typeof hubRoutes)[number]) => {
    const perDirection = direction === "to_hub" ? r.richtpreis_to_hub_cents : r.richtpreis_from_hub_cents;
    return perDirection ?? r.fixed_price_cents;
  };

  const { data: connect, isLoading: connectLoading, refetch: refetchConnect } = useQuery({
    queryKey: ["connect-status", user?.id],
    enabled: Boolean(user),
    queryFn: api.connectStatus,
  });

  const pickHub = (id: string) => {
    setHubId(id);
    if (routes?.find((r) => r.id === routeId)?.hub.id !== id) setRouteId("");
  };
  // Phones: 2–3 column grid of 52px tiles (city + code), so all 13 airports
  // fit on about one screen. From md up: the original inline chips.
  const hubCls = (active: boolean) =>
    `flex min-h-[3.25rem] min-w-0 flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-all md:inline-block md:min-h-0 md:rounded-full md:px-3.5 md:py-1.5 md:text-sm md:font-semibold ${
      active ? "border-foreground bg-foreground text-background" : "border-border hover:border-foreground/40"
    }`;

  const submit = async () => {
    if (!selected || !date || !time) {
      toast.error("Bitte Strecke, Datum und Uhrzeit wählen.");
      return;
    }
    setSubmitting(true);
    try {
      const { ride_group_id } = await api.createRide({
        route_id: selected.route.id,
        direction: selected.direction,
        departure_at: berlinToIso(date, time),
        meeting_point: meetingPoint || undefined,
        seats_total: seats,
        num_persons: persons,
        rides_along: ridesAlong,
        ...(receiptMode ? { receipt_duty_accepted: receiptDuty } : {}),
      });
      // A copy left over from a Stripe trip (page kept alive by the back/forward
      // cache) must not prefill the next ride with this one
      discardDraft();
      toast.success("Deine Fahrt ist online!");
      navigate(`/fahrt/${ride_group_id}`);
    } catch (err) {
      // New terms in force (H.3): TermsGate re-reads and asks for consent
      if (err instanceof ApiRequestError && err.code === "terms_update_required") {
        queryClient.invalidateQueries({ queryKey: ["terms-accepted"] });
        requestTermsConsent();
      }
      toast.error((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const startOnboarding = async () => {
    setOnboardingBusy(true);
    // Keep what was entered so far; Stripe sends the user back to a fixed URL
    saveDraft({ routeId, direction, hubId, date, time, seats, persons, meetingPoint, search: params.toString() });
    try {
      const res = await api.connectOnboarding();
      if (res.url) {
        const back = new URLSearchParams();
        if (routeId) {
          back.set("route", routeId);
          back.set("richtung", direction);
        }
        if (date) back.set("datum", date);
        const query = back.toString();
        rememberOnboardingReturn(query ? `/fahrt-erstellen?${query}` : "/fahrt-erstellen");
        window.location.href = res.url;
        return;
      }
      discardDraft();
      // Already set up (e.g. in another tab): refresh the gate, the form stays as it is
      if (res.already_complete) await refetchConnect();
    } catch (err) {
      discardDraft();
      toast.error((err as Error).message);
    } finally {
      setOnboardingBusy(false);
    }
  };

  const showSignIn = !authLoading && !user;
  // Back here after signing in (password, mail link or the code from the mail:
  // Auth and AuthConfirm keep the query string) with route, direction and day
  // still picked
  const signInHref = `/auth?redirect=${encodeURIComponent(
    params.toString() ? `/fahrt-erstellen?${params.toString()}` : "/fahrt-erstellen",
  )}`;
  const showConnectGate = Boolean(user && !connectLoading && !connect?.onboarded);
  // Phones: once a route is picked the publish button moves into a bar fixed
  // to the bottom of the screen (the in-page button is then hidden below md).
  const showMobileBar = Boolean(selected) && !showSignIn && !showConnectGate;
  const publishDisabled = submitting || !selected || !date || !ridesAlong || (receiptMode && (!receiptDuty || !receiptTerms));

  // Summary line in the mobile bar — display only, the submit still uses berlinToIso as before.
  const whenLabel = (() => {
    if (!date) return "Bitte noch Datum wählen";
    if (!time) return "Bitte noch Uhrzeit wählen";
    try {
      return formatDepartureShort(berlinToIso(date, time));
    } catch {
      return "";
    }
  })();

  const labelCls = "text-sm font-semibold";
  const cardCls = "rounded-2xl border border-border/70 bg-card p-5 shadow-lift space-y-5 md:p-6";
  // iOS Safari: native date/time fields otherwise ignore our height/width and centre their value.
  const dateTimeCls =
    "min-w-0 max-md:appearance-none max-md:[&::-webkit-date-and-time-value]:text-left";

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />

      <main className="flex-1">
        <div className="container max-w-2xl py-8 md:py-14">
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
            <h1 className="text-3xl font-bold md:text-4xl">Fahrt anbieten</h1>
            <p className="mt-2 text-muted-foreground">
              Du legst die Fahrt an, bestellst das Taxi und zahlst den Fahrer.
              Die Anteile deiner Mitfahrer bekommst du automatisch ausgezahlt.
            </p>
          </motion.div>

          {showSignIn ? (
            <div className={`${cardCls} mt-8 text-center`}>
              <p className="text-sm text-muted-foreground">
                Melde dich an, um eine Fahrt anzubieten.
              </p>
              <Button asChild className="w-full sm:w-auto">
                <Link to={signInHref}>Anmelden</Link>
              </Button>
            </div>
          ) : (
            <div className="mt-8 space-y-5">
              {/* Strecke */}
              <div className={cardCls}>
                <p className={labelCls}>Strecke</p>
                <div
                  className="flex w-full rounded-full border border-border p-1 md:inline-flex md:w-auto"
                  role="radiogroup"
                  aria-label="Richtung"
                >
                  {([
                    ["from_hub", "Vom Flughafen"],
                    ["to_hub", "Zum Flughafen"],
                  ] as const).map(([d, label]) => (
                    <button
                      key={d}
                      type="button"
                      role="radio"
                      aria-checked={direction === d}
                      onClick={() => setDirection(d)}
                      className={`h-11 min-w-0 flex-1 rounded-full px-1.5 text-sm font-semibold transition-colors md:h-auto md:flex-none md:px-4 md:py-1.5 ${
                        direction === d ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Flughafen</p>
                  <div className="mt-2 grid grid-cols-2 gap-2 min-[375px]:grid-cols-3 md:flex md:flex-wrap">
                    {hubs.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        title={h.name}
                        aria-pressed={h.id === activeHubId}
                        onClick={() => pickHub(h.id)}
                        className={hubCls(h.id === activeHubId)}
                      >
                        {/* Phones: tile */}
                        <span className="w-full break-words text-sm font-semibold leading-tight md:hidden">
                          {h.city_name}
                        </span>
                        <span className="mt-0.5 text-xs opacity-60 md:hidden">{h.code}</span>
                        {/* md+: chip, exactly as before */}
                        <span className="hidden md:inline">
                          {h.city_name} <span className="font-normal opacity-60">· {h.code}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
                {activeHubId && (
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {direction === "from_hub" ? "Wohin?" : "Von wo?"}
                    </p>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {hubRoutes.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          aria-pressed={r.id === routeId}
                          onClick={() => setRouteId(r.id)}
                          className={`min-w-0 rounded-xl border p-3.5 text-left transition-all ${
                            r.id === routeId
                              ? "border-foreground bg-foreground/[0.03] ring-1 ring-foreground"
                              : "border-border hover:border-foreground/40"
                          }`}
                        >
                          <p className="break-words text-sm font-semibold">{r.city.name}</p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {receiptMode ? "Richtpreis" : "Festpreis"} {formatEuro(receiptMode ? directionPrice(r) : r.fixed_price_cents)} · ~{r.duration_min} Min
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {selected && (
                  <div className="rounded-xl bg-secondary/60 p-3.5">
                    <RoutePath from={selected.from} to={selected.to} compact stacked className="[&_span]:!text-sm" />
                  </div>
                )}
              </div>

              {/* Zeit & Plätze */}
              <div className={cardCls}>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="min-w-0 space-y-1.5">
                    <label htmlFor="ride-date" className={`block ${labelCls}`}>Datum</label>
                    <Input
                      id="ride-date"
                      type="date"
                      className={dateTimeCls}
                      value={date}
                      min={new Date().toISOString().split("T")[0]}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <label htmlFor="ride-time" className={`block ${labelCls}`}>Abfahrt</label>
                    <Input
                      id="ride-time"
                      type="time"
                      className={dateTimeCls}
                      value={time}
                      onChange={(e) => setTime(e.target.value)}
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 md:gap-4">
                  <div className="min-w-0">
                    <p className={labelCls}>Plätze im Taxi</p>
                    <p className="text-xs text-muted-foreground">Inklusive dir (Standard-Taxi: 4)</p>
                  </div>
                  <Stepper
                    label="Plätze im Taxi"
                    value={seats}
                    setValue={(n) => { setSeats(n); setPersons(Math.min(persons, n - 1)); }}
                    min={2}
                    max={8}
                  />
                </div>
                <div className="flex items-center justify-between gap-3 md:gap-4">
                  <div className="min-w-0">
                    <p className={labelCls}>Davon reist du mit</p>
                    <p className="text-xs text-muted-foreground">Du + Begleitung</p>
                  </div>
                  <Stepper label="Davon reist du mit" value={persons} setValue={setPersons} min={1} max={seats - 1} />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="ride-meeting-point" className={`block ${labelCls}`}>Treffpunkt (optional)</label>
                  <Input
                    id="ride-meeting-point"
                    placeholder="z. B. Hauptbahnhof, Ausgang Kiellinie"
                    value={meetingPoint}
                    maxLength={200}
                    enterKeyHint="done"
                    onChange={(e) => setMeetingPoint(e.target.value)}
                  />
                </div>
                <label htmlFor="rides-along" className="flex min-h-11 cursor-pointer items-start gap-3 text-sm font-semibold">
                  <Checkbox
                    id="rides-along"
                    className="mt-0.5 h-5 w-5"
                    checked={ridesAlong}
                    onCheckedChange={(v) => setRidesAlong(v === true)}
                    aria-required="true"
                  />
                  <span>{RIDES_ALONG_LABEL}</span>
                </label>
              </div>

              {/* Preis-Preview: Beleg-Abrechnung (F.3) */}
              {selected && receiptMode && receiptTerms && (
                <div className={cardCls}>
                  <p className={labelCls}>So teilt sich der Preis</p>
                  <p className="text-sm leading-relaxed" data-testid="receipt-summary">
                    {createRideSummary({
                      from: selected.from,
                      to: selected.to,
                      richtpreisCents: receiptTerms.richtpreisCents,
                      seatShareCents: receiptTerms.seatShareCents,
                      rCapCents: receiptTerms.rCapCents,
                      rMaxCents: receiptTerms.rulesVersion === 2 ? receiptTerms.rMaxCents : null,
                    })}
                  </p>
                  <label htmlFor="receipt-duty" className="flex min-h-11 cursor-pointer items-start gap-3 text-sm font-semibold">
                    <Checkbox
                      id="receipt-duty"
                      className="mt-0.5 h-5 w-5"
                      checked={receiptDuty}
                      onCheckedChange={(v) => setReceiptDuty(v === true)}
                      aria-required="true"
                    />
                    <span>{RECEIPT_DUTY_LABEL}</span>
                  </label>
                </div>
              )}
              {/* Preis-Preview */}
              {selected && !receiptMode && (
                <div className={cardCls}>
                  <p className={labelCls}>So teilt sich der Preis</p>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between gap-3 text-muted-foreground">
                      <span className="min-w-0 break-words">Festpreis {selected.from} → {selected.to}</span>
                      <span className="shrink-0 text-right">{formatEuro(selected.route.fixed_price_cents)}</span>
                    </div>
                    <div className="flex justify-between gap-3 text-muted-foreground">
                      <span className="min-w-0">Anteil pro Platz ({seats} Plätze)</span>
                      <span className="shrink-0 text-right">{formatEuro(seatPrice)}</span>
                    </div>
                    <div className="flex justify-between gap-3 border-t border-border pt-2 font-semibold">
                      <span className="min-w-0">Du erhältst pro Mitfahrer-Platz</span>
                      <span className="shrink-0 text-right text-success">{formatEuro(seatPrice)}</span>
                    </div>
                    <div className="flex justify-between gap-3 font-display font-bold">
                      <span className="min-w-0">Voll besetzt zahlst du effektiv</span>
                      <span className="shrink-0 text-right">
                        {formatEuro(selected.route.fixed_price_cents - seatPrice * (seats - persons))}
                      </span>
                    </div>
                  </div>
                  <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    Mitfahrer zahlen ihren Anteil + 15 % Servicegebühr. Die Auszahlung
                    an dich läuft automatisch, frühestens 48 Stunden nach der Abfahrt.
                    Meldet jemand, dass die Fahrt nicht stattgefunden hat, wartet sie,
                    bis wir den Fall geprüft haben. Du zahlst den Taxifahrer direkt.
                  </p>
                </div>
              )}

              {/* Connect gate + submit */}
              {showConnectGate ? (
                <div className={`${cardCls} border-accent bg-accent/10`}>
                  <div className="flex items-start gap-3">
                    <CreditCard className="mt-0.5 h-5 w-5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">Zahlungsempfang einrichten</p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Damit wir dir die Anteile deiner Mitfahrer auszahlen können,
                        verbinde einmalig dein Bankkonto (über Stripe, dauert ~2 Minuten).
                      </p>
                      <Button className="mt-4 w-full sm:w-auto" onClick={startOnboarding} disabled={onboardingBusy}>
                        {onboardingBusy ? <Loader2 className="animate-spin" /> : null}
                        Jetzt einrichten
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <Button
                  size="lg"
                  className={`w-full ${showMobileBar ? "hidden md:inline-flex" : ""}`}
                  onClick={submit}
                  disabled={publishDisabled}
                >
                  {submitting ? <Loader2 className="animate-spin" /> : null}
                  Fahrt veröffentlichen
                </Button>
              )}
            </div>
          )}
        </div>
      </main>

      <Footer />

      {showMobileBar && (
        /* Keeps the end of the page (footer) clear of the fixed bar on phones */
        <div aria-hidden="true" className="h-[calc(3.75rem+max(1rem,env(safe-area-inset-bottom)))] md:hidden" />
      )}
      <AnimatePresence>
        {showMobileBar && selected && (
          <motion.div
            key="publish-bar"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="glass fixed inset-x-0 bottom-0 z-30 border-t border-border/60 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_-16px_hsl(24_10%_9%/0.18)] md:hidden"
          >
            <div className="container flex items-center gap-3">
              {/* Ride summary next to the button from 375px up; on a 320px screen the button takes the full width */}
              <div className="hidden min-w-0 flex-1 min-[375px]:block">
                <p className="truncate text-sm font-semibold leading-tight">
                  {selected.from} → {selected.to}
                </p>
                <p className={`mt-0.5 truncate text-xs ${date && time ? "text-muted-foreground" : "font-semibold text-foreground"}`}>
                  {whenLabel}
                </p>
              </div>
              <Button
                className="h-12 min-w-0 flex-1 px-5 text-[15px] min-[375px]:flex-none min-[375px]:shrink-0"
                onClick={submit}
                disabled={publishDisabled}
              >
                {submitting ? <Loader2 className="animate-spin" /> : null}
                <span className="min-[375px]:hidden">Fahrt veröffentlichen</span>
                <span className="hidden min-[375px]:inline">Veröffentlichen</span>
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default CreateRide;
