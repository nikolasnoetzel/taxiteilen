// Initiator upload flow for receipt rides (spec F.4): photo, preview, kind,
// amount with live preview, date, trip questions, confirmation, submit with
// retry on the same paths; and the "Ich habe keinen Beleg" path.
import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, ImageIcon, Loader2, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { formatEuro } from "@/lib/pricing";
import type { SettlementTerms } from "@/lib/settlement";
import type { NoReceiptReason, ReceiptKind, SubmitReceiptPart } from "@/lib/settlement-api";
import {
  NO_RECEIPT_REASONS,
  RECEIPT_KIND_CHIPS,
  RECEIPT_MASKING_HINT,
  amountWarnings,
  chipDate,
  isValidReceiptTotal,
  parseEuroInput,
  receiptAmountProblems,
  uploadPreview,
  uploadPreviewText,
} from "@/lib/settlement-view";
import {
  ReceiptImageError,
  IMAGE_UNREADABLE,
  newReceiptPaths,
  prepareReceiptImage,
  uploadReceipt,
  type PreparedReceipt,
  type ReceiptPaths,
} from "@/lib/receipt-capture";
import { ChoiceChips, EuroInput } from "./controls";

type Source = "camera" | "library" | "digital";

interface CabDraft {
  prepared: PreparedReceipt | null;
  paths: ReceiptPaths | null;
  source: Source | null;
  capturedAt: string | null;
  accepted: boolean;
  kind: "meter_print" | "handwritten_or_stamped" | "app_ereceipt" | null;
  total: string;
  tip: string;
  date: string | null;
  otherDate: string;
  taxiNumber: string;
  error: string | null;
  busy: boolean;
}

const emptyCab = (): CabDraft => ({
  prepared: null,
  paths: null,
  source: null,
  capturedAt: null,
  accepted: false,
  kind: null,
  total: "",
  tip: "",
  date: null,
  otherDate: "",
  taxiNumber: "",
  error: null,
  busy: false,
});

function CaptureButtons({ onFile, disabled }: { onFile: (file: File, source: Source) => void; disabled?: boolean }) {
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const digital = useRef<HTMLInputElement>(null);
  const pick = (source: Source) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) onFile(file, source);
  };
  return (
    <div className="grid gap-2 min-[375px]:grid-cols-2">
      <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden onChange={pick("camera")} />
      <input ref={library} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden onChange={pick("library")} />
      <input ref={digital} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden onChange={pick("digital")} />
      <Button type="button" className="min-[375px]:col-span-2" onClick={() => camera.current?.click()} disabled={disabled}>
        <Camera aria-hidden /> Foto machen
      </Button>
      <Button type="button" variant="outline" onClick={() => library.current?.click()} disabled={disabled}>
        <ImageIcon aria-hidden /> Aus der Galerie
      </Button>
      <Button type="button" variant="outline" onClick={() => digital.current?.click()} disabled={disabled}>
        <Smartphone aria-hidden /> Digitaler Beleg (Screenshot)
      </Button>
    </div>
  );
}

function cabTotalCents(c: CabDraft): number | null {
  return parseEuroInput(c.total);
}
function cabTipCents(c: CabDraft): number {
  return c.tip.trim() ? parseEuroInput(c.tip) ?? -1 : 0;
}
function cabDate(c: CabDraft): string | null {
  return c.date === "other" ? (c.otherDate || null) : c.date;
}

export function ReceiptUpload({
  rideId,
  terms,
  otherPersons,
  fareLowCents,
  windowDates,
  allowNoReceipt,
  noReceiptCapCents,
  title = "Taxibeleg hochladen",
  onDone,
}: {
  rideId: string;
  terms: SettlementTerms;
  otherPersons: number;
  fareLowCents: number | null;
  windowDates: string[];
  allowNoReceipt: boolean;
  noReceiptCapCents: number | null;
  title?: string;
  onDone: () => void;
}) {
  const [cabs, setCabs] = useState<CabDraft[]>([emptyCab()]);
  const [cabCount, setCabCount] = useState<1 | 2>(1);
  const [commonDestination, setCommonDestination] = useState<"yes" | "no" | null>(null);
  const [privateExtra, setPrivateExtra] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [noReceipt, setNoReceipt] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(
    () => () => {
      for (const c of cabs) if (c.prepared) URL.revokeObjectURL(c.prepared.previewUrl);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const update = (i: number, patch: Partial<CabDraft>) =>
    setCabs((prev) => prev.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  const onFile = async (i: number, file: File, source: Source) => {
    update(i, { busy: true, error: null });
    try {
      const prepared = await prepareReceiptImage(file);
      setCabs((prev) =>
        prev.map((c, j) => {
          if (j !== i) return c;
          if (c.prepared) URL.revokeObjectURL(c.prepared.previewUrl);
          return {
            ...c,
            prepared,
            paths: newReceiptPaths(rideId, prepared.originalExt),
            source,
            capturedAt: new Date().toISOString(),
            accepted: false,
            kind: c.kind ?? (source === "digital" ? "app_ereceipt" : null),
            busy: false,
          };
        }),
      );
    } catch (err) {
      update(i, { busy: false, error: err instanceof ReceiptImageError ? err.message : IMAGE_UNREADABLE });
    }
  };

  const setCount = (n: 1 | 2) => {
    setCabCount(n);
    setCabs((prev) => (n === 2 ? (prev.length < 2 ? [...prev, emptyCab()] : prev) : prev.slice(0, 1)));
  };

  const activeCabs = cabs.slice(0, cabCount);
  const totals = activeCabs.map(cabTotalCents);
  const tips = activeCabs.map(cabTipCents);
  const allTotalsOk = totals.every((t) => isValidReceiptTotal(t));
  const sumTotal = totals.reduce<number>((a, t) => a + (t ?? 0), 0);
  const sumTip = tips.reduce<number>((a, t) => a + Math.max(t, 0), 0);
  const extraCents = commonDestination === "no" ? parseEuroInput(privateExtra) ?? -1 : 0;
  const preview = useMemo(() => {
    if (!allTotalsOk || tips.some((t) => t < 0) || extraCents < 0) return null;
    return uploadPreview({ terms, totalCents: sumTotal, tipCents: sumTip, privateExtraCents: extraCents, otherPersons });
  }, [allTotalsOk, tips, extraCents, terms, sumTotal, sumTip, otherPersons]);
  const warnings = preview ? amountWarnings({ sharedCents: preview.sharedCents, rCapCents: terms.rCapCents, fareLowCents, rMaxCents: terms.rulesVersion === 2 ? terms.rMaxCents : null }) : [];
  // Per-field reasons, so "Beleg einreichen" never stays disabled without saying why.
  const tipProblem = (c: CabDraft) =>
    receiptAmountProblems({ totalCents: cabTotalCents(c), tipCents: c.tip.trim() ? cabTipCents(c) : null, privateExtraCents: null }).tip;
  const extraProblem = commonDestination === "no" && allTotalsOk
    ? receiptAmountProblems({ totalCents: sumTotal, tipCents: sumTip, privateExtraCents: extraCents >= 0 ? extraCents : null }).privateExtra
    : null;
  const amountProblem = activeCabs.map(tipProblem).find(Boolean) ?? extraProblem;

  const cabReady = (c: CabDraft) =>
    Boolean(c.prepared && c.accepted && c.kind && isValidReceiptTotal(cabTotalCents(c)) && cabTipCents(c) >= 0 && cabDate(c));
  const ready =
    activeCabs.every(cabReady) && commonDestination !== null && (commonDestination === "yes" || extraCents >= 0) && preview && confirmed;

  const submit = async () => {
    if (!ready) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const uploads = await Promise.all(activeCabs.map((c) => uploadReceipt(c.prepared!, c.paths!)));
      const parts: SubmitReceiptPart[] = activeCabs.map((c, i) => ({
        cab_index: (i + 1) as 1 | 2,
        storage_path: c.paths!.storagePath,
        // Nur ein ausdrücklich gescheitertes Original fällt weg (U8)
        original_path: uploads[i]?.originalUploaded === false ? null : c.paths!.originalPath,
        kind: c.kind as ReceiptKind,
        total_cents: cabTotalCents(c)!,
        tip_cents: Math.max(cabTipCents(c), 0),
        receipt_date: cabDate(c)!,
        taxi_number: c.taxiNumber.trim() || null,
      }));
      await api.submitReceipt({
        ride_group_id: rideId,
        receipts: parts,
        trip_shape: cabCount === 2 ? "two_cabs" : "single_cab",
        common_destination: commonDestination === "yes",
        private_extra_cents: Math.max(extraCents, 0),
        capture: { source: activeCabs[0].source ?? "library", client_captured_at: activeCabs[0].capturedAt ?? new Date().toISOString() },
        confirm_original: true,
      });
      setDone(true);
      onDone();
      requestAnimationFrame(() => headingRef.current?.focus());
    } catch (err) {
      // Images stay in memory and the paths stay the same: "Erneut senden" repeats safely
      setSubmitError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <div className="space-y-2" role="status">
        <h3 ref={headingRef} tabIndex={-1} className="font-display text-lg font-bold outline-none">
          Beleg eingereicht
        </h3>
        <p className="text-sm">Heb den Beleg auf, bis die Abrechnung durch ist (etwa 3 Tage).</p>
      </div>
    );
  }

  if (noReceipt) {
    return <NoReceiptForm rideId={rideId} capCents={noReceiptCapCents} onCancel={() => setNoReceipt(false)} onDone={onDone} />;
  }

  return (
    <div className="space-y-5">
      <h3 className="font-display text-lg font-bold">{title}</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">{RECEIPT_MASKING_HINT}</p>

      {activeCabs.map((c, i) => (
        <div key={i} className="space-y-4">
          {cabCount === 2 && <p className="text-sm font-semibold">{i === 0 ? "Erstes Taxi" : "Zweites Taxi"}</p>}
          {!c.prepared && (
            <>
              <CaptureButtons disabled={c.busy} onFile={(f, s) => onFile(i, f, s)} />
              {c.busy && (
                <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Foto wird vorbereitet…
                </p>
              )}
            </>
          )}
          {c.error && (
            <p className="text-sm font-semibold text-destructive" role="alert">
              {c.error}
            </p>
          )}
          {c.prepared && (
            <div className="space-y-3">
              <div className="max-h-[70vh] overflow-auto rounded-xl border border-border [touch-action:pinch-zoom_pan-x_pan-y]">
                <img
                  src={c.prepared.previewUrl}
                  alt={`Dein Taxibeleg${cabCount === 2 ? ` (${i === 0 ? "erstes" : "zweites"} Taxi)` : ""}`}
                  className="w-full"
                />
              </div>
              {!c.accepted ? (
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      URL.revokeObjectURL(c.prepared!.previewUrl);
                      update(i, { prepared: null, paths: null, accepted: false });
                    }}
                  >
                    Neu aufnehmen
                  </Button>
                  <Button type="button" onClick={() => update(i, { accepted: true })}>
                    Passt
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  className="px-0 underline"
                  onClick={() => {
                    URL.revokeObjectURL(c.prepared!.previewUrl);
                    update(i, { prepared: null, paths: null, accepted: false });
                  }}
                >
                  Neu aufnehmen
                </Button>
              )}
            </div>
          )}

          {c.accepted && (
            <div className="space-y-4">
              <ChoiceChips
                legend="Was für ein Beleg ist das?"
                value={c.kind}
                options={RECEIPT_KIND_CHIPS.map((k) => ({ value: k.code, label: k.label }))}
                onChange={(kind) => update(i, { kind })}
              />
              <EuroInput
                id={`receipt-total-${i}`}
                label="Betrag auf dem Beleg (wie gedruckt)"
                value={c.total}
                invalid={c.total.trim() !== "" && !isValidReceiptTotal(cabTotalCents(c))}
                onChange={(total) => update(i, { total })}
              />
              <EuroInput
                id={`receipt-tip-${i}`}
                label="davon Trinkgeld (optional)"
                large={false}
                value={c.tip}
                invalid={c.tip.trim() !== "" && cabTipCents(c) < 0}
                error={tipProblem(c)}
                hint="Das Trinkgeld wird nicht geteilt."
                onChange={(tip) => update(i, { tip })}
              />
              <ChoiceChips
                legend="Datum auf dem Beleg"
                value={c.date}
                options={[...windowDates.map((d) => ({ value: d, label: chipDate(d) })), { value: "other", label: "anderes Datum" }]}
                onChange={(date) => update(i, { date })}
              />
              {c.date === "other" && (
                <div className="space-y-1.5">
                  <label htmlFor={`receipt-date-${i}`} className="block text-sm font-semibold">
                    Datum
                  </label>
                  <Input
                    id={`receipt-date-${i}`}
                    type="date"
                    className="h-12 text-base"
                    value={c.otherDate}
                    onChange={(e) => update(i, { otherDate: e.target.value })}
                  />
                </div>
              )}
              <div className="space-y-1.5">
                <label htmlFor={`receipt-taxi-${i}`} className="block text-sm font-semibold">
                  Taxi-Nummer (falls auf dem Beleg)
                </label>
                <Input
                  id={`receipt-taxi-${i}`}
                  className="h-12 text-base"
                  maxLength={40}
                  autoComplete="off"
                  value={c.taxiNumber}
                  onChange={(e) => update(i, { taxiNumber: e.target.value })}
                />
              </div>
            </div>
          )}
        </div>
      ))}

      {activeCabs[0].accepted && (
        <div className="space-y-4 border-t border-border pt-4">
          <ChoiceChips
            legend="Endete die Fahrt für alle am gemeinsamen Ziel?"
            value={commonDestination}
            options={[
              { value: "yes", label: "Ja" },
              { value: "no", label: "Nein" },
            ]}
            onChange={setCommonDestination}
          />
          {commonDestination === "no" && (
            <EuroInput
              id="receipt-private-extra"
              label="Wie viel vom Betrag war nur für dich (Umweg, eigener Halt)?"
              large={false}
              value={privateExtra}
              invalid={privateExtra.trim() !== "" && extraCents < 0}
              error={extraProblem}
              hint="Diesen Teil trägst du selbst."
              onChange={setPrivateExtra}
            />
          )}
          <ChoiceChips
            legend="Wie viele Taxis?"
            value={String(cabCount) as "1" | "2"}
            options={[
              { value: "1", label: "1" },
              { value: "2", label: "2" },
            ]}
            onChange={(v) => setCount(v === "2" ? 2 : 1)}
          />
        </div>
      )}

      <div aria-live="polite" className="text-sm">
        {preview && (
          <p className="rounded-xl bg-secondary px-3 py-2 leading-relaxed" data-testid="upload-preview">
            {uploadPreviewText(preview)}
          </p>
        )}
        {warnings.map((w) => (
          <p key={w} className="mt-2 font-semibold text-amber-700 dark:text-amber-400">
            {w}
          </p>
        ))}
      </div>

      {activeCabs.every(cabReady) && commonDestination !== null && (
        <div className="space-y-3 border-t border-border pt-4">
          <label htmlFor="receipt-confirm" className="flex min-h-11 cursor-pointer items-start gap-3 text-sm font-semibold">
            <Checkbox
              id="receipt-confirm"
              className="mt-0.5 h-5 w-5"
              checked={confirmed}
              onCheckedChange={(v) => setConfirmed(v === true)}
            />
            <span>Ich bestätige: Das ist der Originalbeleg dieser Fahrt.</span>
          </label>
          {submitError && (
            <p className="text-sm font-semibold text-destructive" role="alert">
              {submitError}
            </p>
          )}
          {!preview && amountProblem && (
            <p id="receipt-blocked" className="text-sm font-semibold text-destructive" role="status">
              {amountProblem} Bitte prüf die Beträge oben.
            </p>
          )}
          <Button
            type="button"
            size="lg"
            className="w-full"
            onClick={submit}
            disabled={!ready || submitting}
            aria-describedby={!preview && amountProblem ? "receipt-blocked" : undefined}
          >
            {submitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {submitting ? "Wird hochgeladen…" : submitError ? "Erneut senden" : "Beleg einreichen"}
          </Button>
        </div>
      )}

      {allowNoReceipt && (
        <button type="button" className="min-h-11 text-sm font-semibold underline" onClick={() => setNoReceipt(true)}>
          Ich habe keinen Beleg
        </button>
      )}
    </div>
  );
}

function NoReceiptForm({
  rideId,
  capCents,
  onCancel,
  onDone,
}: {
  rideId: string;
  capCents: number | null;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState<NoReceiptReason | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amountCents = amount.trim() ? parseEuroInput(amount) : null;
  const amountOk = !amount.trim() || isValidReceiptTotal(amountCents);

  const send = async () => {
    if (!reason || !amountOk) return;
    setBusy(true);
    setError(null);
    try {
      await api.declareNoReceipt({ ride_group_id: rideId, reason, ...(amountCents ? { total_cents: amountCents } : {}) });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <h3 className="font-display text-lg font-bold">Ich habe keinen Beleg</h3>
      <ChoiceChips
        legend="Was ist passiert?"
        value={reason}
        options={NO_RECEIPT_REASONS.map((r) => ({ value: r.code, label: r.label }))}
        onChange={setReason}
      />
      <EuroInput
        id="no-receipt-amount"
        label="Was hat die Fahrt gekostet?"
        value={amount}
        invalid={!amountOk}
        enterKeyHint="done"
        onChange={setAmount}
      />
      <p className="text-sm leading-relaxed text-muted-foreground">
        Ohne Beleg rechnen wir höchstens mit {capCents ? formatEuro(capCents) : "dem niedrigsten üblichen Preis"} ab, und nur
        wenn ein Mitfahrer die Fahrt bestätigt. Kommt der Beleg noch per App, lade ihn hier hoch.
      </p>
      {error && (
        <p className="text-sm font-semibold text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Zurück
        </Button>
        <Button type="button" onClick={send} disabled={!reason || !amountOk || busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Absenden
        </Button>
      </div>
    </div>
  );
}
