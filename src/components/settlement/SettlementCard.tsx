// Card #abrechnung on RideDetail for receipt rides (spec F.4 to F.6). The
// initiator uploads the receipt and sees the state of the payout; riders see
// the receipt, confirm or object, and follow their refund. Fixed-price rides
// never render this card.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Loader2, Receipt } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { formatEuro } from "@/lib/pricing";
import { isNoReceiptHold, rideWindowDates, type SettlementTerms } from "@/lib/settlement";
import type { RideSettlementView } from "@/integrations/supabase/types";
import {
  RECEIPT_PROBLEM_REASONS,
  RESUBMIT_REASON_TEXT,
  expectedPayoutAt,
  formatDeadline,
  hoursLeft,
  initiatorStatusText,
  initiatorTopupText,
  isDemocratic,
  isValidReceiptTotal,
  initiatorPayoutLine,
  noReceiptCapCents,
  parseEuroInput,
  payoutSplitAt,
  endSentence,
  riderPriceLine,
  riderRefundLine,
  riderStatusText,
  riderTopupState,
  settledWithoutReceipt,
  topupLimitLabel,
  topupPath,
  type SettlementExtra,
} from "@/lib/settlement-view";
import { newWitnessPath, prepareReceiptImage, uploadWitnessPhoto } from "@/lib/receipt-capture";
import { ReceiptUpload } from "./ReceiptUpload";
import { ProblemDialog } from "./ProblemDialog";
import { ChoiceChips, EuroInput } from "./controls";

type ReceiptView = Extract<RideSettlementView, { model: "receipt" }>;

const cardCls = "rounded-2xl border border-border/70 bg-card p-5 shadow-lift space-y-4";

export interface SettlementCardProps {
  rideId: string;
  view: ReceiptView;
  extra: SettlementExtra | null | undefined;
  terms: SettlementTerms;
  initiatorName: string;
  departureAt: string;
  durationMin: number;
  /** persons of the other held bookings (initiator payout estimate) */
  otherPersons: number;
  fareLowCents: number | null;
  connectReady?: boolean;
  /** answer preselected from the mail link (?fahrt=ja|nein|nicht-dabei); still needs an explicit send */
  presetRideAnswer?: RideAnswer | null;
  /** D2 config topup_default_advance_enabled: the initiator may read the "bis zu" advance sentence */
  topupAdvanceEnabled?: boolean;
  onChanged: () => void;
}

export type RideAnswer = "yes" | "no" | "not_there";

/** The no-receipt rules apply: hold, or "kein Beleg" declared and still no receipt (same rule as the cron). */
function holdOf(view: ReceiptView, extra: SettlementExtra | null | undefined): boolean {
  return Boolean(view.no_receipt_hold) || isNoReceiptHold({
    status: view.status,
    receiptsCount: (view.receipts ?? []).length,
    noReceiptDeclared: Boolean(extra?.no_receipt_declared),
  });
}

/** R_max of a democratic ride (v2), else null. */
function rMaxOf(view: ReceiptView, terms: SettlementTerms): number | null {
  if (!isDemocratic(terms) && view.rules_version !== 2) return null;
  return view.r_max_cents ?? terms.rMaxCents ?? null;
}

/** What is distributed: v1 min(F, R_cap), v2 min(F, R_max). */
function countedOf(view: ReceiptView, extra: SettlementExtra | null | undefined, terms: SettlementTerms): number | null {
  if (extra?.counted_amount_cents != null) return extra.counted_amount_cents;
  if (view.shared_amount_cents == null) return null;
  const limit = rMaxOf(view, terms) ?? view.r_cap_cents ?? terms.rCapCents;
  return Math.min(view.shared_amount_cents, limit);
}

const TONE_CLS: Record<"neutral" | "amber" | "red" | "success", string> = {
  neutral: "border-border bg-muted/40",
  amber: "border-amber-500/50 bg-amber-50 dark:bg-amber-950/30",
  red: "border-destructive/50 bg-destructive/5",
  success: "border-emerald-600/40 bg-emerald-50 dark:bg-emerald-950/30",
};

/**
 * One-shot answer (attestations): the chips only select, a button sends
 * (WCAG 3.2.2: arrow keys on a radio group must not submit). "Nein" and
 * "War nicht dabei" need a second confirmation because they stop the payout.
 */
function AnswerQuestion<T extends string>({
  legend,
  options,
  initial,
  negative,
  busy,
  onSend,
}: {
  legend: string;
  options: readonly { value: T; label: string }[];
  initial?: T | null;
  negative: readonly T[];
  busy: boolean;
  onSend: (value: T) => void;
}) {
  const [value, setValue] = useState<T | null>(initial ?? null);
  const [confirming, setConfirming] = useState(false);
  const label = options.find((o) => o.value === value)?.label;
  return (
    <div className="space-y-3">
      <ChoiceChips
        legend={legend}
        value={value}
        options={options}
        onChange={(v) => {
          setValue(v);
          setConfirming(false);
        }}
      />
      {confirming && value ? (
        <div className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3" role="alert">
          <p className="text-sm font-semibold">
            Du antwortest „{label}“. Das können wir danach nicht mehr ändern. Sicher?
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" disabled={busy} onClick={() => onSend(value)}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Ja, so senden
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
              Zurück
            </Button>
          </div>
        </div>
      ) : (
        <Button
          variant="outline"
          disabled={busy || value === null}
          onClick={() => {
            if (value === null) return;
            if (negative.includes(value)) setConfirming(true);
            else onSend(value);
          }}
        >
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Antwort senden
        </Button>
      )}
    </div>
  );
}

function useReceiptImages(rideId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["receipt-images", rideId],
    enabled,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: () => api.getReceiptImage(rideId),
  });
}

function ReceiptThumbnails({ rideId, view, initiatorName }: { rideId: string; view: ReceiptView; initiatorName: string }) {
  const available = (view.receipts ?? []).filter((r) => r.image_available);
  const { data } = useReceiptImages(rideId, available.length > 0);
  const [large, setLarge] = useState<string | null>(null);
  if (!available.length || !data) return null;
  const amount = view.shared_amount_cents != null ? `, Betrag laut ${initiatorName}: ${formatEuro(view.shared_amount_cents)}` : "";
  return (
    <div className="flex flex-wrap gap-3">
      {data.images
        .filter((img) => img.url)
        .map((img) => {
          const meta = view.receipts?.find((r) => r.id === img.receipt_id);
          const alt = `Taxibeleg, hochgeladen am ${meta ? new Date(meta.uploaded_at).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" }) : ""}${amount}`;
          return (
            <button
              key={img.receipt_id}
              type="button"
              aria-label="Beleg groß anzeigen"
              className="h-24 w-20 overflow-hidden rounded-lg border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setLarge(img.url)}
            >
              <img src={img.url!} alt={alt} className="h-full w-full object-cover" />
            </button>
          );
        })}
      <Dialog open={Boolean(large)} onOpenChange={(v) => !v && setLarge(null)}>
        <DialogContent className="max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] overflow-auto p-2 sm:max-w-2xl">
          <DialogTitle className="sr-only">Taxibeleg</DialogTitle>
          {large && <img src={large} alt="Taxibeleg" className="w-full [touch-action:pinch-zoom_pan-x_pan-y]" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function QuoteField({ rideId, quoted, onSaved }: { rideId: string; quoted: number | null | undefined; onSaved: () => void }) {
  const [value, setValue] = useState(quoted ? (quoted / 100).toFixed(2).replace(".", ",") : "");
  const [busy, setBusy] = useState(false);
  const cents = parseEuroInput(value);
  const save = async () => {
    if (!isValidReceiptTotal(cents)) return;
    setBusy(true);
    try {
      await api.setQuote(rideId, cents);
      toast.success("Gespeichert. Deine Mitfahrer sehen den Preis jetzt.");
      onSaved();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <EuroInput
        id="quote"
        label="Zugesagter Preis der Zentrale (optional)"
        large={false}
        value={value}
        invalid={value.trim() !== "" && !isValidReceiptTotal(cents)}
        hint="Hat dir die Zentrale einen Festpreis genannt? Trag ihn ein, dann sehen deine Mitfahrer, was sie voraussichtlich zahlen."
        enterKeyHint="done"
        onChange={setValue}
      />
      <Button variant="outline" onClick={save} disabled={busy || !isValidReceiptTotal(cents) || cents === quoted}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
        Preis speichern
      </Button>
    </div>
  );
}

function ObjectionResponses({ extra, onDone }: { extra: SettlementExtra; onDone: () => void }) {
  const open = extra.open_objections.filter((o) => !o.responded && new Date(o.respond_until).getTime() > Date.now());
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  if (!open.length) return null;
  const send = async (id: string) => {
    const text = (texts[id] ?? "").trim();
    if (!text) return;
    setBusy(id);
    try {
      await api.respondObjection(id, text);
      toast.success("Danke, deine Antwort ist bei uns.");
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-4 border-t border-border pt-4">
      {open.map((o) => {
        const label = RECEIPT_PROBLEM_REASONS.find((r) => r.code === o.reason_code)?.label ?? "Etwas stimmt nicht";
        return (
          <div key={o.id} className="space-y-2">
            <label htmlFor={`objection-${o.id}`} className="block text-sm font-semibold">
              Ein Mitfahrer hat sich gemeldet: „{label}“. Deine Antwort (einmal möglich, bis {formatDeadline(o.respond_until)})
            </label>
            <Textarea
              id={`objection-${o.id}`}
              className="text-base"
              maxLength={1000}
              value={texts[o.id] ?? ""}
              onChange={(e) => setTexts((t) => ({ ...t, [o.id]: e.target.value }))}
            />
            <Button variant="outline" onClick={() => send(o.id)} disabled={busy === o.id || !(texts[o.id] ?? "").trim()}>
              {busy === o.id ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Antwort senden
            </Button>
          </div>
        );
      })}
    </div>
  );
}

function InitiatorView(props: SettlementCardProps) {
  const { rideId, view, extra, terms, otherPersons, fareLowCents, departureAt, durationMin, onChanged } = props;
  const status = view.status;
  const init = view.initiator;
  const [replacing, setReplacing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const departed = new Date(departureAt).getTime() <= now;
  const soon = new Date(departureAt).getTime() - 30 * 60_000 <= now;
  // The value frozen on the settlement (large rides: with the surcharge) is what declare-no-receipt uses.
  const fareLow = extra?.fare_low_cents ?? fareLowCents;
  const nrCap = view.richtpreis_cents ? noReceiptCapCents(view.richtpreis_cents, fareLow) : null;
  const hold = holdOf(view, extra);
  const rMax = rMaxOf(view, terms);
  const split =
    rMax != null && view.shared_amount_cents != null && view.shared_amount_cents > 0
      ? payoutSplitAt(terms, otherPersons, view.shared_amount_cents)
      : null;
  const topupText = initiatorTopupText(init?.topups, { advanceEnabled: props.topupAdvanceEnabled });
  const text = initiatorStatusText({
    rMaxCents: rMax,
    payoutSplit: split,
    status,
    noReceiptHold: hold,
    countedCents: countedOf(view, extra, terms),
    richtpreisCents: terms.richtpreisCents,
    expectedAtRichtpreisCents: expectedPayoutAt(terms, otherPersons, terms.richtpreisCents),
    receiptTotalCents: extra?.receipt_total_cents,
    sharedCents: view.shared_amount_cents,
    expectedPayoutCents: init?.expected_payout_cents,
    settleDueAt: view.settle_due_at,
    backstopAt: extra?.hold_backstop_at,
    noReceiptCapCents: nrCap,
    connectReady: props.connectReady,
  });
  // Payout decoupling (amendment 9): when Stripe frees the transferred money.
  // payout_transferred_cents covers the bookings only; on a ride with top-ups
  // the line says so (review fix: it differs from "Ausgezahlt" above).
  const transferredCents = extra?.payout_transferred_cents ?? null;
  const bookingsOnly = transferredCents != null && (init?.topups?.count ?? 0) > 0;
  const payoutLine =
    status === "settled" && init?.expected_payout_cents != null
      ? initiatorPayoutLine({
          amountCents: transferredCents ?? init.expected_payout_cents - (init?.netted_cents ?? 0),
          availableOn: extra?.payout_available_on,
          bookingsOnly,
        })
      : status === "executing" && extra?.payout_available_on && (transferredCents ?? 0) > 0
        ? initiatorPayoutLine({ amountCents: transferredCents as number, availableOn: extra.payout_available_on, bookingsOnly })
        : null;
  const uploadStates = ["awaiting_receipt", "resubmit_requested", "no_receipt_hold"];
  const canUpload = Boolean(init?.can_upload);
  // After "kein Beleg" (escalated, no receipt) the initiator can still upload one: same form as in the hold.
  const showUpload = canUpload && (uploadStates.includes(status ?? "") || hold || (status === "pending_ride" && departed));
  const canReplace = canUpload && !showUpload && !hold && ["in_review", "escalated", "approved", "extracting"].includes(status ?? "");
  const due =
    status === "resubmit_requested" ? extra?.resubmit_due_at : hold ? extra?.hold_backstop_at : view.receipt_due_at;
  const netted = init?.netted_cents ?? 0;
  const left = hoursLeft(due, now);
  const windowDates = view.effective_departure_at ? rideWindowDates(view.effective_departure_at, durationMin) : [];
  const quoteOpen =
    (status === "pending_ride" || status === "awaiting_receipt") &&
    !(view.receipts ?? []).length &&
    now <= new Date(departureAt).getTime() + 30 * 60_000;

  return (
    <>
      {status === "pending_ride" && soon && !departed && (
        <p className="rounded-xl bg-accent px-3 py-2 text-sm font-semibold text-accent-foreground">
          Lass dir am Ende eine Quittung vom Taxameter geben und fotografiere sie hier.
        </p>
      )}
      {status === "resubmit_requested" && (
        <p className="rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm font-semibold" role="status">
          {RESUBMIT_REASON_TEXT[extra?.resubmit_reason ?? ""] ?? "Wir brauchen ein besseres Foto vom Beleg."} Bitte lade ein neues Foto hoch
          {extra?.resubmit_due_at ? ` bis ${formatDeadline(extra.resubmit_due_at)}` : ""}.
        </p>
      )}
      {text && status !== "resubmit_requested" && (
        <p className="text-sm leading-relaxed" role="status">
          {text}
        </p>
      )}
      {topupText && (
        <p className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm leading-relaxed" role="status">
          {topupText}
        </p>
      )}
      {status === "settled" && init?.expected_payout_cents != null && (
        <p className="text-sm font-semibold" role="status">
          Ausgezahlt: {formatEuro(init.expected_payout_cents - netted)}
          {netted > 0 ? ` (${formatEuro(netted)} mit einer offenen Forderung verrechnet)` : ""}
        </p>
      )}
      {payoutLine && (
        <p className="text-sm leading-relaxed text-muted-foreground" role="status">
          {payoutLine}
        </p>
      )}
      {showUpload && left !== null && <p className="text-sm font-semibold">Noch {left} {left === 1 ? "Stunde" : "Stunden"}</p>}
      {quoteOpen && <QuoteField rideId={rideId} quoted={view.quoted_fare_cents} onSaved={onChanged} />}
      {showUpload && (
        <ReceiptUpload
          rideId={rideId}
          terms={terms}
          otherPersons={otherPersons}
          fareLowCents={fareLow}
          windowDates={windowDates}
          allowNoReceipt={status === "awaiting_receipt" || status === "resubmit_requested" || (status === "pending_ride" && departed)}
          noReceiptCapCents={nrCap}
          title={status === "escalated" && hold ? "Beleg doch hochladen" : undefined}
          onDone={onChanged}
        />
      )}
      {canReplace &&
        (replacing ? (
          <ReceiptUpload
            rideId={rideId}
            terms={terms}
            otherPersons={otherPersons}
            fareLowCents={fareLow}
            windowDates={windowDates}
            allowNoReceipt={false}
            noReceiptCapCents={nrCap}
            title="Beleg ersetzen"
            onDone={() => {
              setReplacing(false);
              onChanged();
            }}
          />
        ) : (
          <Button variant="outline" onClick={() => setReplacing(true)}>
            Beleg ersetzen
          </Button>
        ))}
      {extra && <ObjectionResponses extra={extra} onDone={onChanged} />}
    </>
  );
}

function WitnessPhoto({ rideId, onDone }: { rideId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const prepared = await prepareReceiptImage(file);
      const path = newWitnessPath(rideId);
      await uploadWitnessPhoto(prepared, path);
      URL.revokeObjectURL(prepared.previewUrl);
      await api.attestRide({ ride_group_id: rideId, meter_photo_path: path });
      toast.success("Danke, das Foto ist bei uns.");
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border px-4 text-sm font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
      <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={busy} onChange={(e) => pick(e.target.files?.[0])} />
      {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Receipt className="h-4 w-4" aria-hidden />}
      Foto vom Taxameter hochladen
    </label>
  );
}

function RiderView(props: SettlementCardProps) {
  const { rideId, view, extra, initiatorName, terms, onChanged } = props;
  const my = view.my;
  const status = view.status;
  const [busy, setBusy] = useState(false);
  if (!my) return null;
  const witness = my.witness;
  const hold = holdOf(view, extra);
  const amountKnown = Boolean(view.amount_final) && view.shared_amount_cents != null;
  const counted = countedOf(view, extra, terms);
  const capped = amountKnown && counted != null && counted < view.shared_amount_cents!;
  const rMax = rMaxOf(view, terms);
  const topupState = riderTopupState({
    topup: my.topup,
    expectedTopupCents: my.expected_topup_cents,
    chargeFromAt: view.settle_due_at,
  });
  const text = riderStatusText({
    status,
    initiatorName,
    amountFinal: amountKnown,
    backstopAt: extra?.hold_backstop_at,
    refundedCents: my.refunded_cents ?? my.expected_refund_cents,
    refundStatus: my.refunded_cents != null ? (my.refund_status ?? "succeeded") : my.refund_status,
    noReceiptHold: hold,
    finalCents: my.expected_share_cents != null && my.expected_fee_cents != null
      ? my.expected_share_cents + my.expected_fee_cents
      : null,
    topup: my.topup,
    refundWaiting: extra?.my_refund?.waiting === true,
    refundExpectedOn: extra?.my_refund?.expected_on ?? null,
    refundCreated: extra?.my_refund?.created === true,
    refundCents: my.expected_refund_cents,
  });
  const withoutReceipt = settledWithoutReceipt(extra, view.receipts);
  const showReceipt = !hold && ["extracting", "in_review", "approved", "escalated"].includes(status ?? "");
  const answered = my.attestation?.receipt_answer != null;
  const askReceipt = showReceipt && witness && !answered && (view.receipts ?? []).length > 0;
  const askRide = hold && witness && my.attestation?.ride_happened == null;
  const settledAt = extra?.settled_at ? new Date(extra.settled_at).getTime() : null;
  const postWindow = status === "settled" && settledAt !== null && Date.now() < settledAt + 30 * 86_400_000;
  const receiptReasons = my.can_object || postWindow;
  const showProblem = status !== "void" && status !== "pending_ride" && my.objection?.status !== "open";

  const attest = async (input: Parameters<typeof api.attestRide>[0]) => {
    setBusy(true);
    try {
      await api.attestRide(input);
      toast.success("Danke!");
      onChanged();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {text && (
        <p className="text-sm leading-relaxed" role="status">
          {text}
        </p>
      )}
      {status === "awaiting_receipt" && witness && <WitnessPhoto rideId={rideId} onDone={onChanged} />}
      {showReceipt && witness && <ReceiptThumbnails rideId={rideId} view={view} initiatorName={initiatorName} />}
      {showReceipt && amountKnown && (
        <div className="space-y-1 text-sm">
          <p>
            {riderPriceLine({
              withoutReceipt,
              receiptTotalCents: extra?.receipt_total_cents,
              sharedCents: view.shared_amount_cents!,
              countedCents: counted,
              capped,
            })}
          </p>
          {capped && !withoutReceipt &&
            (rMax != null ? (
              <p>
                Verteilt werden höchstens {formatEuro(counted!)} ({topupLimitLabel(terms.topupMaxPct)}). Den Rest trägt {endSentence(initiatorName)}
              </p>
            ) : (
              <p>
                Verteilt werden höchstens {formatEuro(counted!)} (Richtpreis plus 10 %). Den Rest trägt {endSentence(initiatorName)}
              </p>
            ))}
          {my.expected_share_cents != null && my.expected_fee_cents != null && (
            <p>
              Dein Anteil: {formatEuro(my.expected_share_cents)} + {formatEuro(my.expected_fee_cents)} Gebühr
            </p>
          )}
          {my.expected_refund_cents != null && !(rMax != null && (my.expected_topup_cents ?? 0) > 0) && (
            <p className="font-semibold">{riderRefundLine(my.expected_refund_cents)}</p>
          )}
        </div>
      )}
      {topupState && (
        <div className={`space-y-2 rounded-xl border px-3 py-3 text-sm ${TONE_CLS[topupState.tone]}`} role="status">
          <p className="font-semibold">{topupState.title}</p>
          <p className="leading-relaxed">{topupState.text}</p>
          {topupState.payable && topupState.topupId && my.topup && (
            <Button asChild>
              <Link to={topupPath(topupState.topupId)}>{formatEuro(my.topup.amount_cents)} bezahlen</Link>
            </Button>
          )}
        </div>
      )}
      {askReceipt && (
        <div className="space-y-2">
          <AnswerQuestion
            legend="Passt der Beleg zu eurer Fahrt?"
            options={[
              { value: "confirm", label: "Ja" },
              { value: "deny", label: "Nein" },
            ] as const}
            negative={["deny"] as const}
            busy={busy}
            onSend={(v) => attest({ ride_group_id: rideId, receipt_answer: v })}
          />
          {view.objection_deadline && <p className="text-xs text-muted-foreground">Frist: {formatDeadline(view.objection_deadline)}</p>}
        </div>
      )}
      {answered && showReceipt && (
        <p className="text-xs text-muted-foreground">
          {my.attestation?.receipt_answer === "confirm" ? "Du hast den Beleg bestätigt." : "Danke, wir prüfen den Beleg."}
        </p>
      )}
      {askRide && (
        <AnswerQuestion<RideAnswer>
          legend="Hat die Fahrt mit dir stattgefunden?"
          options={[
            { value: "yes", label: "Ja" },
            { value: "no", label: "Nein" },
            { value: "not_there", label: "War nicht dabei" },
          ]}
          initial={props.presetRideAnswer ?? null}
          negative={["no", "not_there"]}
          busy={busy}
          onSend={(v) => attest({ ride_group_id: rideId, ride_happened: v })}
        />
      )}
      {my.objection && my.objection.status === "open" && (
        <p className="text-sm text-muted-foreground" role="status">
          Du hast dich gemeldet. Wir prüfen das, bevor abgerechnet wird.
        </p>
      )}
      {showProblem && (
        <ProblemDialog rideId={rideId} receiptReasons={receiptReasons} witness={witness} onDone={onChanged} triggerClassName="w-full sm:w-auto" />
      )}
    </>
  );
}

export function SettlementCard(props: SettlementCardProps) {
  const isInitiator = Boolean(props.view.is_initiator);
  return (
    <section id="abrechnung" aria-labelledby="abrechnung-title" className={cardCls}>
      <h2 id="abrechnung-title" className="font-display text-lg font-bold">
        Abrechnung
      </h2>
      {isInitiator ? <InitiatorView {...props} /> : <RiderView {...props} />}
    </section>
  );
}
