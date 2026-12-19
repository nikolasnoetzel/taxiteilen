// Admin tab "Belege" (spec F.7): review queue for receipt rides with a blind
// first look. The admin reads the photo and types what it says before the
// card reveals the initiator's numbers, the checks and the recommendation.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import { api, ApiRequestError } from "@/lib/api";
import { berlinToIso } from "@/lib/format";
import { formatEuro } from "@/lib/pricing";
import { ADJUST_REASON_CODES, CHECK_DEFS } from "@/lib/settlement";
import type {
  AdminSettlementCard,
  FraudLabel,
  ReceiptKind,
  ReviewDecision,
  ReviewDecisionInput,
  TopupPreviewRow,
} from "@/lib/settlement-api";
import {
  RECEIPT_PROBLEM_REASONS,
  chipDate,
  formatDeadline,
  noReceiptCapCents,
  parseEuroInput,
} from "@/lib/settlement-view";
import { ChoiceChips, EuroInput } from "./controls";

export const ADMIN_FILTERS = [
  { key: "review", label: "Prüfen", statuses: ["in_review", "extracting"] },
  { key: "escalated", label: "Eskaliert", statuses: ["escalated"] },
  { key: "no_receipt", label: "Ohne Beleg", statuses: ["no_receipt_hold", "resubmit_requested"] },
  { key: "approved", label: "Freigegeben", statuses: ["approved"] },
  { key: "drill", label: "Drill", statuses: [] as string[] },
  { key: "all", label: "Alle", statuses: [] as string[] },
] as const;
type FilterKey = (typeof ADMIN_FILTERS)[number]["key"];

const SHORTCUTS_KEY = "taxiteilen.admin.shortcuts";

const KIND_OPTIONS: { value: ReceiptKind; label: string }[] = [
  { value: "meter_print_tse", label: "Taxameter mit TSE" },
  { value: "meter_print", label: "Taxameter" },
  { value: "handwritten_or_stamped", label: "Handschrift/Stempel" },
  { value: "app_ereceipt", label: "App" },
  { value: "alt_proof", label: "Anderer Nachweis" },
];

const REASON_OPTIONS = [
  { value: "as_read", label: "Wie abgelesen" },
  { value: "tip_removed", label: "Trinkgeld herausgerechnet" },
  { value: "typo", label: "Tippfehler" },
  { value: "above_cap", label: "Über der Puffergrenze" },
  { value: "unreadable", label: "Unlesbar" },
  { value: "wrong_date", label: "Falsches Datum" },
  { value: "duplicate", label: "Doppelt eingereicht" },
  { value: "no_receipt", label: "Kein Beleg" },
  { value: "alt_proof", label: "Anderer Nachweis" },
  { value: "detour", label: "Umweg" },
  { value: "objection_upheld", label: "Meldung berechtigt" },
  { value: "objection_rejected", label: "Meldung unberechtigt" },
  { value: "ride_not_happened", label: "Fahrt fand nicht statt" },
  { value: "fraud", label: "Betrug" },
];

/**
 * "Betrag anpassen" only for a reason of § 6 Abs. 4 AGB (letters a to i); the
 * values are ADJUST_REASON_CODES (review-receipt refuses any other).
 */
const ADJUST_REASON_OPTIONS: { value: (typeof ADJUST_REASON_CODES)[number]; label: string }[] = [
  { value: "declared_mismatch", label: "a) Gedruckter Betrag weicht von der Angabe ab" },
  { value: "tip_removed", label: "b) Trinkgeld im Betrag" },
  { value: "detour", label: "c) Strecke oder Halt nur für den Initiator" },
  { value: "typo", label: "d) Offensichtlich vertippt" },
  { value: "duplicate", label: "e) Beleg schon für eine andere Fahrt verwendet" },
  { value: "objection_upheld", label: "f) Einspruch berechtigt" },
  { value: "alt_proof", label: "g) Anderer Nachweis" },
  { value: "above_limit", label: "h) Über der Höchstgrenze" },
  { value: "fraud", label: "i) Beleg verändert, erfunden oder von einer anderen Fahrt" },
];

const isAdjustReason = (r: string) => (ADJUST_REASON_CODES as readonly string[]).includes(r);

const FRAUD_OPTIONS: { value: FraudLabel; label: string }[] = [
  { value: "genuine", label: "Echt" },
  { value: "tip_included", label: "Trinkgeld enthalten" },
  { value: "typo", label: "Tippfehler" },
  { value: "inflated", label: "Betrag erhöht" },
  { value: "reused", label: "Wiederverwendet" },
  { value: "other_trip", label: "Andere Fahrt" },
  { value: "edited_image", label: "Bild bearbeitet" },
  { value: "unknown", label: "Unklar" },
];
const STRIKING: FraudLabel[] = ["inflated", "reused", "other_trip", "edited_image"];

const STATUS_LABEL: Record<string, string> = {
  pending_ride: "Vor der Fahrt",
  awaiting_receipt: "Wartet auf Beleg",
  extracting: "Wird gelesen",
  in_review: "Prüfen",
  escalated: "Eskaliert",
  resubmit_requested: "Neues Foto angefordert",
  no_receipt_hold: "Ohne Beleg",
  approved: "Freigegeben",
  executing: "Wird ausgeführt",
  settled: "Abgerechnet",
  void: "Aufgelöst",
};

function isTextField(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return !["checkbox", "radio", "button", "submit"].includes(type);
  }
  return (el as HTMLElement).isContentEditable;
}

export function shortcutsAllowed(enabled: boolean, active: Element | null): boolean {
  return enabled && !isTextField(active);
}

function berlinTime(iso: string): string {
  return new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }).format(new Date(iso));
}

/** Image with zoom and rotate that never touches the page zoom. */
function ReceiptImage({ src, alt, zoomSignal }: { src: string; alt: string; zoomSignal: number }) {
  const [scale, setScale] = useState(1);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (zoomSignal > 0) setScale((s) => (s >= 3 ? 1 : s + 0.5));
  }, [zoomSignal]);
  return (
    <div className="space-y-2">
      <div
        className="max-h-[70vh] overflow-auto rounded-xl border border-border bg-secondary/40"
        tabIndex={0}
        aria-label="Beleg, mit + und - zoomen, mit r drehen"
        onKeyDown={(e) => {
          if (e.key === "+" || e.key === "=") setScale((s) => Math.min(s + 0.5, 4));
          if (e.key === "-") setScale((s) => Math.max(s - 0.5, 1));
          if (e.key.toLowerCase() === "r") setTurn((t) => (t + 90) % 360);
        }}
      >
        <img
          src={src}
          alt={alt}
          className="origin-top-left transition-transform"
          style={{ transform: `scale(${scale}) rotate(${turn}deg)`, transformOrigin: turn ? "center" : "top left" }}
        />
      </div>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => setScale((s) => Math.min(s + 0.5, 4))} aria-label="Vergrößern">
          <ZoomIn aria-hidden />
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setScale((s) => Math.max(s - 0.5, 1))} aria-label="Verkleinern">
          <ZoomOut aria-hidden />
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setTurn((t) => (t + 90) % 360)} aria-label="Drehen">
          <RotateCw aria-hidden />
        </Button>
      </div>
    </div>
  );
}

function useAdminImage(receiptId: string | null) {
  return useQuery({
    queryKey: ["admin-receipt-image", receiptId],
    enabled: Boolean(receiptId),
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: () => api.adminReceiptImage({ receipt_id: receiptId! }),
  });
}

function BlindReadForm({ card, onRead, startedAt }: { card: AdminSettlementCard; onRead: (c: AdminSettlementCard) => void; startedAt: number }) {
  const receipt = card.receipts.find((r) => !r.blind_read_done) ?? card.receipts[0];
  const { data: img } = useAdminImage(receipt?.has_image ? receipt.id : null);
  const [amount, setAmount] = useState("");
  const [tip, setTip] = useState("");
  const [date, setDate] = useState<string | null>(null);
  const [otherDate, setOtherDate] = useState("");
  const [time, setTime] = useState("");
  const [company, setCompany] = useState("");
  const [taxi, setTaxi] = useState("");
  const [kind, setKind] = useState<ReceiptKind | null>(null);
  const [tseSerial, setTseSerial] = useState("");
  const [tseTx, setTseTx] = useState("");
  const [unreadable, setUnreadable] = useState(false);
  const [busy, setBusy] = useState(false);
  const amountCents = parseEuroInput(amount);
  const tipCents = tip.trim() ? parseEuroInput(tip) : 0;
  const ok = unreadable || (amountCents !== null && amountCents > 0 && tipCents !== null);
  // A printed date outside the ride window is the main fraud signal: it can be typed as it is.
  const readDate = date === "other" ? (otherDate || null) : date;
  const start = card.effective_departure_at;
  const end = new Date(new Date(start).getTime() + card.duration_min * 60_000).toISOString();

  const send = async () => {
    if (!ok || !receipt) return;
    setBusy(true);
    try {
      const res = await api.reviewBlindRead({
        ride_group_id: card.ride_group_id,
        time_to_decision_ms: Date.now() - startedAt,
        blind_read: {
          receipt_id: receipt.id,
          amount_total_cents: unreadable ? null : amountCents,
          tip_cents: unreadable ? null : tipCents,
          // German time whatever the admin's browser zone is
          receipt_datetime: !unreadable && readDate && time ? berlinToIso(readDate, time) : null,
          company: company.trim() || null,
          taxi_number: taxi.trim() || null,
          receipt_kind: kind,
          tse: tseSerial.trim() || tseTx.trim() ? { serial: tseSerial.trim() || null, tx_number: tseTx.trim() || null } : null,
          unreadable,
        },
      });
      onRead(res.card);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!receipt) return null;
  return (
    <div className="space-y-4">
      <p className="text-sm font-semibold">
        Fahrt am {card.window_dates.map(chipDate).join(" / ")}, etwa {berlinTime(start)} bis {berlinTime(end)}
      </p>
      {img?.url ? <ReceiptImage src={img.url} alt="Taxibeleg" zoomSignal={0} /> : <p className="text-sm text-muted-foreground">Kein Bild.</p>}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <label htmlFor={`br-unreadable-${card.ride_group_id}`} className="flex min-h-11 items-center gap-3 text-sm font-semibold">
          <Checkbox id={`br-unreadable-${card.ride_group_id}`} checked={unreadable} onCheckedChange={(v) => setUnreadable(v === true)} />
          Unlesbar
        </label>
        {!unreadable && (
          <>
            <EuroInput id={`br-amount-${card.ride_group_id}`} label="Betrag wie gedruckt" value={amount} onChange={setAmount} />
            <EuroInput id={`br-tip-${card.ride_group_id}`} label="Trinkgeld" large={false} value={tip} onChange={setTip} />
            <ChoiceChips
              legend="Datum"
              value={date}
              options={[...card.window_dates.map((d) => ({ value: d, label: chipDate(d) })), { value: "other", label: "anderes Datum" }]}
              onChange={setDate}
            />
            {date === "other" && (
              <div className="space-y-1.5">
                <label htmlFor={`br-date-${card.ride_group_id}`} className="block text-sm font-semibold">
                  Datum wie gedruckt
                </label>
                <Input
                  id={`br-date-${card.ride_group_id}`}
                  type="date"
                  className="h-11 text-base"
                  value={otherDate}
                  onChange={(e) => setOtherDate(e.target.value)}
                />
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor={`br-time-${card.ride_group_id}`} className="block text-sm font-semibold">Uhrzeit</label>
                <Input id={`br-time-${card.ride_group_id}`} type="time" className="h-11 text-base" value={time} onChange={(e) => setTime(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor={`br-company-${card.ride_group_id}`} className="block text-sm font-semibold">Unternehmen</label>
                <Input id={`br-company-${card.ride_group_id}`} className="h-11 text-base" value={company} onChange={(e) => setCompany(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor={`br-taxi-${card.ride_group_id}`} className="block text-sm font-semibold">Taxi-Nummer</label>
                <Input id={`br-taxi-${card.ride_group_id}`} className="h-11 text-base" value={taxi} onChange={(e) => setTaxi(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor={`br-tse-${card.ride_group_id}`} className="block text-sm font-semibold">TSE-Seriennummer</label>
                <Input id={`br-tse-${card.ride_group_id}`} className="h-11 text-base" value={tseSerial} onChange={(e) => setTseSerial(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor={`br-tsetx-${card.ride_group_id}`} className="block text-sm font-semibold">TSE-Transaktion</label>
                <Input id={`br-tsetx-${card.ride_group_id}`} className="h-11 text-base" value={tseTx} onChange={(e) => setTseTx(e.target.value)} />
              </div>
            </div>
            <ChoiceChips legend="Art des Belegs" value={kind} options={KIND_OPTIONS} onChange={setKind} />
          </>
        )}
        <Button type="submit" disabled={!ok || busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Ablesen speichern und aufdecken
        </Button>
      </form>
    </div>
  );
}

function checkText(result: string): { text: string; cls: string } {
  if (result === "fail") return { text: "auffällig", cls: "text-destructive font-semibold" };
  if (result === "pass") return { text: "unauffällig", cls: "text-foreground" };
  return { text: "nicht geprüft", cls: "text-muted-foreground" };
}

type Shortcut = { key: string; at: number } | null;

/** Exported for the component test that feeds the real settlementCard() output. */
export function RevealedCard({ card, onDecided, startedAt, shortcut }: { card: AdminSettlementCard; onDecided: () => void; startedAt: number; shortcut: Shortcut }) {
  const firstReceipt = card.receipts[0];
  const { data: img } = useAdminImage(firstReceipt?.has_image ? firstReceipt.id : null);
  const blind = card.receipts.map((r) => r.blind_read).filter(Boolean);
  const blindTotal = blind.reduce((a, b) => a + (b!.amount_total_cents ?? 0), 0);
  const blindUnreadable = blind.some((b) => b!.note === "unreadable" || b!.amount_total_cents == null);
  const declaredTotal = card.declared_total_cents ?? null;
  const diffFlag = declaredTotal != null && blind.length > 0 && !blindUnreadable && Math.abs(blindTotal - declaredTotal) > 100;
  const shared = card.declared_shared_cents ?? null;
  const aboveCap = shared != null && shared > card.r_cap_cents;
  // D2: rides on the democratic rules settle above the cap with a top-up
  const v2 = card.rules_version === 2;
  const rMax = v2 ? card.r_max_cents ?? null : null;
  const aboveLimit = rMax != null && shared != null && shared > rMax;
  const noReceiptCase = card.status === "no_receipt_hold" || Boolean(card.no_receipt_declared_reason);
  const nrCap = noReceiptCapCents(card.richtpreis_cents, card.fare_low_cents);
  const openObjections = (card.objections ?? []).filter((o) => o.status === "open");

  const [decision, setDecision] = useState<ReviewDecision | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<string>("as_read");
  const [note, setNote] = useState("");
  const [fraud, setFraud] = useState<FraudLabel | null>(null);
  const [strike, setStrike] = useState(false);
  const [rider, setRider] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, "upheld" | "rejected">>({});
  const [busy, setBusy] = useState(false);
  const [confirmTopup, setConfirmTopup] = useState(false);
  const [tripMatches, setTripMatches] = useState(false);
  const [topupPreview, setTopupPreview] = useState<TopupPreviewRow[] | null>(card.topups_preview ?? null);
  const [serverAsksTopup, setServerAsksTopup] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!shortcut) return;
    if (shortcut.key === "a") setDecision("approve");
    if (shortcut.key === "e") setDecision("adjust");
    if (shortcut.key === "r" && blindUnreadable) setDecision("resubmit");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortcut?.at]);

  const amountCents = parseEuroInput(amount);
  const needsAmount = decision === "adjust";
  // The fare the decision would distribute (adjust: the new total minus tip and private part)
  const decisionShared =
    decision === "adjust" && amountCents !== null
      ? amountCents - (card.declared_tip_cents ?? 0) - (card.declared_private_extra_cents ?? 0)
      : shared;
  const topupDecision =
    v2 &&
    (decision === "approve" || decision === "adjust" || decision === "approve_at_limit") &&
    ((decisionShared != null && decisionShared > card.r_cap_cents) || serverAsksTopup);
  const topupConfirmed = !topupDecision || (confirmTopup && tripMatches);
  const needsRider = decision === "refund_rider" || decision === "reclassify_no_show";
  const objectionsDone = openObjections.every((o) => outcomes[o.id]);
  const fraudNeedsStrike = fraud !== null && STRIKING.includes(fraud) && !strike && !note.trim();
  // § 6 Abs. 4 AGB: an adjustment names one of the reasons a to i.
  const reasonOptions = decision === "adjust" ? ADJUST_REASON_OPTIONS : REASON_OPTIONS;
  const reasonOk = decision === "adjust" ? isAdjustReason(reason) : Boolean(reason);
  const ready =
    decision !== null &&
    reasonOk &&
    (!needsAmount || (amountCents !== null && amountCents > 0)) &&
    (!needsRider || rider) &&
    (decision === "dissolve" || objectionsDone) &&
    !fraudNeedsStrike &&
    topupConfirmed;

  const decide = async () => {
    if (!ready || !decision) return;
    setBusy(true);
    const input: ReviewDecisionInput = {
      ride_group_id: card.ride_group_id,
      expected_version: card.version,
      decision,
      reason_code: reason,
      time_to_decision_ms: Date.now() - startedAt,
      ...(needsAmount && amountCents ? { amount_total_cents: amountCents } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(fraud ? { fraud_label: fraud } : {}),
      ...(strike ? { strike_initiator: "receipt_fraud" as const } : {}),
      ...(rider ? { rider_user_id: rider } : {}),
      ...(decision === "resubmit" ? { resubmit_reason: "unreadable" as const } : {}),
      ...(openObjections.length ? { objections: openObjections.map((o) => ({ id: o.id, outcome: outcomes[o.id] })) } : {}),
      ...(topupDecision ? { confirm_topup: confirmTopup, trip_matches: tripMatches } : {}),
    };
    try {
      await api.reviewDecide(input);
      toast.success("Entscheidung gespeichert.");
      onDecided();
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "version_conflict") {
        queryClient.invalidateQueries({ queryKey: ["admin-settlements"] });
      }
      if (err instanceof ApiRequestError && err.code === "topup_confirmation_required") {
        const rows = (err.details as { topups?: TopupPreviewRow[] } | undefined)?.topups;
        if (Array.isArray(rows)) setTopupPreview(rows);
        setServerAsksTopup(true);
      }
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const actions: { value: ReviewDecision; label: string; show: boolean }[] = [
    { value: "approve", label: "Freigeben", show: !noReceiptCase || card.receipts.length > 0 },
    { value: "adjust", label: "Betrag anpassen", show: card.receipts.length > 0 },
    // v1: cap the fare; v2: never capped below R_max, only "bis Höchstgrenze" above it
    { value: "approve_capped", label: "Bis Puffergrenze", show: aboveCap && !v2 },
    { value: "approve_at_limit", label: "Bis Höchstgrenze verteilen", show: aboveLimit },
    { value: "settle_no_receipt", label: "Ohne Beleg abrechnen", show: noReceiptCase },
    { value: "resubmit", label: "Neues Foto anfordern", show: blindUnreadable },
    { value: "refund_rider", label: "Mitfahrer erstatten", show: (card.riders ?? []).length > 0 },
    { value: "reclassify_no_show", label: "No-Show korrigieren", show: (card.riders ?? []).some((r) => r.kind === "no_show") },
    { value: "dissolve", label: "Fahrt auflösen", show: true },
  ];

  return (
    <div className="space-y-4">
      {img?.url && <ReceiptImage src={img.url} alt="Taxibeleg" zoomSignal={shortcut?.key === "z" ? shortcut.at : 0} />}
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Abgelesen (blind)</dt>
        <dd>{blindUnreadable ? "unlesbar" : formatEuro(blindTotal)}</dd>
        <dt className="text-muted-foreground">Angegeben</dt>
        <dd className={diffFlag ? "font-bold text-destructive" : ""}>
          {declaredTotal != null ? formatEuro(declaredTotal) : "kein Beleg"}
          {diffFlag ? " (weicht ab)" : ""}
        </dd>
        <dt className="text-muted-foreground">Trinkgeld / nur Initiator</dt>
        <dd>
          {formatEuro(card.declared_tip_cents ?? 0)} / {formatEuro(card.declared_private_extra_cents ?? 0)}
        </dd>
        <dt className="text-muted-foreground">Verteilt (angegeben)</dt>
        <dd>{shared != null ? formatEuro(shared) : "keine Angabe"}</dd>
        <dt className="text-muted-foreground">Richtpreis / Puffergrenze</dt>
        <dd>
          {formatEuro(card.richtpreis_cents)} / {formatEuro(card.r_cap_cents)}
        </dd>
        {rMax != null && (
          <>
            <dt className="text-muted-foreground">Höchstens verteilt</dt>
            <dd className={aboveLimit ? "font-bold text-destructive" : ""}>{formatEuro(rMax)}</dd>
          </>
        )}
        {v2 && card.fare_range_low_cents != null && card.fare_range_high_cents != null && (
          <>
            <dt className="text-muted-foreground">Spanne laut Recherche</dt>
            <dd className={shared != null && shared > card.fare_range_high_cents ? "font-bold text-destructive" : ""}>
              {formatEuro(card.fare_range_low_cents)} bis {formatEuro(card.fare_range_high_cents)}
            </dd>
          </>
        )}
        {v2 && (card.initiator_above_cap_180d ?? 0) > 0 && (
          <>
            <dt className="text-muted-foreground">Initiator über Puffergrenze (180 Tage)</dt>
            <dd className="font-bold text-destructive">{card.initiator_above_cap_180d}</dd>
          </>
        )}
        {card.quoted_fare_cents != null && (
          <>
            <dt className="text-muted-foreground">Zusage der Zentrale</dt>
            <dd>{formatEuro(card.quoted_fare_cents)}</dd>
          </>
        )}
        {noReceiptCase && (
          <>
            <dt className="text-muted-foreground">Ohne Beleg höchstens</dt>
            <dd>{formatEuro(nrCap)}</dd>
          </>
        )}
      </dl>

      {(card.checks ?? []).length > 0 && (
        <div>
          <p className="mb-1 text-sm font-semibold">Prüfungen</p>
          <ul className="space-y-0.5 text-sm">
            {card.checks!.map((c) => {
              const t = checkText(c.result);
              const def = (CHECK_DEFS as Record<string, { label: string }>)[c.code];
              return (
                <li key={c.code} className="flex justify-between gap-3">
                  <span className="min-w-0">{def?.label ?? c.code}</span>
                  <span className={t.cls}>{t.text}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {card.recommendation && (
        <p className="text-sm">
          <span className="font-semibold">Empfehlung:</span> {card.recommendation.decision}
          {card.recommendation.amount_cents != null ? ` ${formatEuro(card.recommendation.amount_cents)}` : ""}
          {card.recommendation.reasons?.length ? ` (${card.recommendation.reasons.join(", ")})` : ""}
        </p>
      )}
      {(card.attestations ?? []).length > 0 && (
        <div className="text-sm">
          <p className="font-semibold">Bestätigungen</p>
          <ul>
            {card.attestations!.map((a, i) => (
              <li key={i}>
                Fahrt: {a.ride_happened ?? "keine Angabe"}, Beleg: {a.receipt_answer ?? "keine Angabe"}
                {a.confirmed_amount_cents != null ? `, Betrag ${formatEuro(a.confirmed_amount_cents)}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(card.disputes ?? []).length > 0 && (
        <p className="text-sm font-semibold text-destructive">Offene Fälle zu dieser Fahrt: {card.disputes!.length} (Tab „Fälle“)</p>
      )}
      {openObjections.map((o) => (
        <div key={o.id} className="space-y-2 rounded-xl border border-border p-3 text-sm">
          <p>
            <span className="font-semibold">Meldung:</span>{" "}
            {RECEIPT_PROBLEM_REASONS.find((r) => r.code === o.reason_code)?.label ?? o.reason_code}
            {o.seen_amount_cents != null ? `, gesehen ${formatEuro(o.seen_amount_cents)}` : ""}
            {o.witness ? " (war im Taxi)" : ""}
          </p>
          {o.note && <p className="text-muted-foreground">„{o.note}“</p>}
          <p className="text-muted-foreground">Antwort Initiator: {o.initiator_response ?? "keine"}</p>
          {o.recommendation?.outcome && <p>Empfehlung: {o.recommendation.outcome === "upheld" ? "berechtigt" : "unberechtigt"}</p>}
          <ChoiceChips
            legend="Bewertung"
            value={outcomes[o.id] ?? null}
            options={[
              { value: "upheld", label: "berechtigt" },
              { value: "rejected", label: "unberechtigt" },
            ]}
            onChange={(v) => setOutcomes((x) => ({ ...x, [o.id]: v }))}
          />
        </div>
      ))}
      {(card.riders ?? []).length > 0 && (
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">Mitfahrer ({card.riders!.length})</summary>
          <ul className="space-y-1">
            {card.riders!.map((r) => (
              <li key={r.payment_id}>
                {r.kind}, {r.persons} P., {formatEuro(r.amount_cents)} ({r.payment_status}){r.resold_persons ? `, ${r.resold_persons} neu verkauft` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
      {card.preview && (
        <p className="text-sm">
          Vorschau: pro Platz {formatEuro(card.preview.seat_share_cents)}, Auszahlung {formatEuro(card.preview.transfer_total_cents)}
          {card.preview.capacity_ok ? "" : " (Kapazität verletzt)"}
        </p>
      )}
      {(card.similar_receipts ?? []).length > 0 && (
        <p className="text-sm font-semibold text-destructive">Ähnliche Belege: {card.similar_receipts!.length}</p>
      )}

      <div className="space-y-3 border-t border-border pt-4">
        <ChoiceChips legend="Entscheidung" value={decision} options={actions.filter((a) => a.show)} onChange={setDecision} />
        {needsAmount && <EuroInput id={`adm-amount-${card.ride_group_id}`} label="Betrag auf dem Beleg" value={amount} onChange={setAmount} />}
        {topupDecision && (
          <div className="space-y-2 rounded-xl border border-amber-500/50 bg-amber-50 p-3 text-sm dark:bg-amber-950/30" data-testid="topup-confirm">
            <p className="font-semibold">
              Nachbelastung: Der Beleg liegt über der Puffergrenze von {formatEuro(card.r_cap_cents)}. Alle Plätze zahlen den Mehrbetrag
              zu gleichen Teilen{rMax != null ? `, verteilt werden höchstens ${formatEuro(rMax)}` : ""}.
            </p>
            {topupPreview && topupPreview.length > 0 ? (
              <ul className="space-y-0.5">
                {topupPreview.map((t, i) => (
                  <li key={t.payment_id}>
                    Buchung {i + 1} ({t.persons} P.): {formatEuro(t.amount_cents)}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">Die Beträge pro Buchung zeigt der Server nach dem ersten Speichern.</p>
            )}
            <label htmlFor={`adm-trip-${card.ride_group_id}`} className="flex min-h-11 items-center gap-3 font-semibold">
              <Checkbox id={`adm-trip-${card.ride_group_id}`} checked={tripMatches} onCheckedChange={(v) => setTripMatches(v === true)} />
              Datum, Uhrzeit, Start und Ziel auf dem Beleg passen zur Fahrt
            </label>
            <label htmlFor={`adm-topup-${card.ride_group_id}`} className="flex min-h-11 items-center gap-3 font-semibold">
              <Checkbox id={`adm-topup-${card.ride_group_id}`} checked={confirmTopup} onCheckedChange={(v) => setConfirmTopup(v === true)} />
              Nachbelastung bestätigen
            </label>
          </div>
        )}
        {needsRider && (
          <ChoiceChips
            legend="Mitfahrer"
            value={rider}
            options={(card.riders ?? [])
              .filter((r) => decision !== "reclassify_no_show" || r.kind === "no_show")
              .map((r, i) => ({ value: r.user_id, label: `${i + 1}: ${r.kind}, ${formatEuro(r.amount_cents)}` }))}
            onChange={setRider}
          />
        )}
        <div className="space-y-1.5">
          <label htmlFor={`adm-reason-${card.ride_group_id}`} className="block text-sm font-semibold">Grund</label>
          <select
            id={`adm-reason-${card.ride_group_id}`}
            className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base"
            value={reasonOptions.some((r) => r.value === reason) ? reason : ""}
            onChange={(e) => setReason(e.target.value)}
          >
            {decision === "adjust" && !isAdjustReason(reason) && <option value="">Grund nach § 6 Abs. 4 AGB wählen</option>}
            {reasonOptions.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`adm-fraud-${card.ride_group_id}`} className="block text-sm font-semibold">Einordnung</label>
          <select
            id={`adm-fraud-${card.ride_group_id}`}
            className="h-11 w-full rounded-xl border border-input bg-background px-3 text-base"
            value={fraud ?? ""}
            onChange={(e) => setFraud((e.target.value || null) as FraudLabel | null)}
          >
            <option value="">keine</option>
            {FRAUD_OPTIONS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        {fraud && STRIKING.includes(fraud) && (
          <label htmlFor={`adm-strike-${card.ride_group_id}`} className="flex min-h-11 items-center gap-3 text-sm font-semibold">
            <Checkbox id={`adm-strike-${card.ride_group_id}`} checked={strike} onCheckedChange={(v) => setStrike(v === true)} />
            Verwarnung für den Initiator (sonst Begründung nötig)
          </label>
        )}
        <div className="space-y-1.5">
          <label htmlFor={`adm-note-${card.ride_group_id}`} className="block text-sm font-semibold">Notiz</label>
          <Textarea id={`adm-note-${card.ride_group_id}`} className="text-base" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {decision === "dissolve" ? (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" className="text-destructive" disabled={!ready || busy}>
                Fahrt auflösen
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Fahrt wirklich auflösen?</AlertDialogTitle>
                <AlertDialogDescription>Alle Mitfahrer bekommen ihr Geld zurück, der Initiator bekommt nichts.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Zurück</AlertDialogCancel>
                <AlertDialogAction onClick={decide}>Auflösen</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : (
          <Button onClick={decide} disabled={!ready || busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Entscheidung speichern
          </Button>
        )}
      </div>
    </div>
  );
}

function SettlementReviewCard({
  card,
  selected,
  shortcut,
  onChanged,
}: {
  card: AdminSettlementCard;
  selected: boolean;
  shortcut: Shortcut;
  onChanged: () => void;
}) {
  const [current, setCurrent] = useState(card);
  const startedAt = useRef(Date.now());
  const ref = useRef<HTMLElement>(null);
  useEffect(() => setCurrent(card), [card]);
  useEffect(() => {
    if (selected) ref.current?.focus({ preventScroll: false });
  }, [selected]);
  return (
    <article
      ref={ref}
      tabIndex={-1}
      aria-label={`${current.route}, ${STATUS_LABEL[current.status] ?? current.status}`}
      className={`space-y-4 rounded-2xl border bg-card p-5 shadow-lift outline-none ${selected ? "border-foreground ring-2 ring-ring" : "border-border/70"}`}
    >
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 font-display text-base font-bold">{current.route}</h3>
        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-bold">{STATUS_LABEL[current.status] ?? current.status}</span>
      </header>
      <p className="text-xs text-muted-foreground">
        {current.settle_due_at ? `Abrechnung ab ${formatDeadline(current.settle_due_at)}` : ""}
        {current.hold_backstop_at ? ` · Frist ohne Beleg ${formatDeadline(current.hold_backstop_at)}` : ""}
      </p>
      {current.blind_read_required ? (
        <BlindReadForm card={current} startedAt={startedAt.current} onRead={setCurrent} />
      ) : (
        <RevealedCard card={current} startedAt={startedAt.current} shortcut={selected ? shortcut : null} onDecided={onChanged} />
      )}
    </article>
  );
}

function DrillList() {
  const { data, refetch } = useQuery({
    queryKey: ["admin-drills"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("review_drills")
        .select("id, answered_at, answer, created_at")
        .order("created_at", { ascending: false })
        .limit(25);
      if (error) throw error;
      return data ?? [];
    },
  });
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const answer = async (id: string, decision: string) => {
    const cents = parseEuroInput(amounts[id] ?? "");
    setBusy(id);
    try {
      const res = await api.reviewDrill({ drill_id: id, decision, blind_read: { amount_total_cents: cents ?? 0 } });
      toast[res.correct ? "success" : "error"](res.correct ? "Richtig." : "Nicht richtig.");
      refetch();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  if (!data?.length) return <p className="py-12 text-center text-muted-foreground">Keine Drills.</p>;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {data.map((d) => (
        <DrillCard key={d.id} id={d.id} answered={Boolean(d.answered_at)} amount={amounts[d.id] ?? ""} busy={busy === d.id}
          onAmount={(v) => setAmounts((a) => ({ ...a, [d.id]: v }))} onAnswer={(dec) => answer(d.id, dec)} />
      ))}
    </div>
  );
}

function DrillCard(props: { id: string; answered: boolean; amount: string; busy: boolean; onAmount: (v: string) => void; onAnswer: (d: string) => void }) {
  const { data: img } = useQuery({
    queryKey: ["admin-drill-image", props.id],
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: () => api.adminReceiptImage({ drill_id: props.id }),
  });
  return (
    <article className="space-y-3 rounded-2xl border border-border/70 bg-card p-5 shadow-lift">
      {props.answered && <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-bold">Drill</span>}
      {img?.url && <ReceiptImage src={img.url} alt="Beleg" zoomSignal={0} />}
      <EuroInput id={`drill-${props.id}`} label="Betrag wie gedruckt" value={props.amount} onChange={props.onAmount} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={props.busy} onClick={() => props.onAnswer("approve")}>Freigeben</Button>
        <Button size="sm" variant="outline" disabled={props.busy} onClick={() => props.onAnswer("dissolve")}>Fahrt auflösen</Button>
        <Button size="sm" variant="outline" disabled={props.busy} onClick={() => props.onAnswer("resubmit")}>Neues Foto</Button>
      </div>
    </article>
  );
}

export function AdminReceipts() {
  const [filter, setFilter] = useState<FilterKey>("review");
  const [shortcutsOn, setShortcutsOn] = useState(() => {
    try {
      return window.localStorage.getItem(SHORTCUTS_KEY) !== "off";
    } catch {
      return true;
    }
  });
  const [selected, setSelected] = useState(0);
  const [shortcut, setShortcut] = useState<Shortcut>(null);
  const queryClient = useQueryClient();
  const statuses = useMemo(() => ADMIN_FILTERS.find((f) => f.key === filter)!.statuses, [filter]);
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-settlements", filter],
    enabled: filter !== "drill",
    queryFn: () => api.adminListSettlements(statuses.length ? { status: [...statuses], limit: 25 } : { limit: 25 }),
  });
  const items = data?.items ?? [];
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: ["admin-settlements"] }), [queryClient]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SHORTCUTS_KEY, shortcutsOn ? "on" : "off");
    } catch {
      /* ignore */
    }
  }, [shortcutsOn]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!shortcutsAllowed(shortcutsOn, document.activeElement)) return;
      const k = e.key.toLowerCase();
      if (k === "j") setSelected((i) => Math.min(i + 1, Math.max(items.length - 1, 0)));
      else if (k === "k") setSelected((i) => Math.max(i - 1, 0));
      else if (["a", "e", "r", "z"].includes(k)) setShortcut({ key: k, at: Date.now() });
      else if (k === "escape") setShortcut(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcutsOn, items.length]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter">
          {ADMIN_FILTERS.map((f) => (
            <Button
              key={f.key}
              size="sm"
              variant={filter === f.key ? "default" : "outline"}
              aria-pressed={filter === f.key}
              className="h-11 md:h-9"
              onClick={() => {
                setFilter(f.key);
                setSelected(0);
              }}
            >
              {f.label}
              {f.statuses.length && data?.counts ? ` (${f.statuses.reduce((a, st) => a + (data.counts[st] ?? 0), 0)})` : ""}
            </Button>
          ))}
        </div>
        <label htmlFor="admin-shortcuts" className="flex min-h-11 items-center gap-2 text-sm">
          <Checkbox id="admin-shortcuts" checked={shortcutsOn} onCheckedChange={(v) => setShortcutsOn(v === true)} />
          Tastenkürzel (J/K, A, E, R, Z, Esc)
        </label>
      </div>
      {filter === "drill" ? (
        <DrillList />
      ) : isLoading ? (
        <p className="py-12 text-center text-muted-foreground">Belege werden geladen…</p>
      ) : error ? (
        <p className="py-12 text-center text-destructive">{(error as Error).message}</p>
      ) : items.length === 0 ? (
        <p className="py-12 text-center text-muted-foreground">Nichts zu prüfen.</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {items.map((c, i) => (
            <SettlementReviewCard
              key={c.ride_group_id}
              card={c}
              selected={i === selected}
              shortcut={i === selected ? shortcut : null}
              onChanged={refresh}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Count for the tab label: open review work. */
export function useAdminReceiptCount(enabled: boolean) {
  return useQuery({
    queryKey: ["admin-settlements", "count"],
    enabled,
    retry: false,
    queryFn: async () => {
      try {
        const res = await api.adminListSettlements({ limit: 1 });
        return Object.values(res.counts ?? {}).reduce((a, b) => a + b, 0);
      } catch {
        return 0;
      }
    },
  });
}
