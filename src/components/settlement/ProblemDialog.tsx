// "Stimmt etwas nicht?" for riders of receipt rides (spec F.5): receipt
// reasons go to object-receipt, ride reasons to open-dispute. Replaces the
// separate "Gab es ein Problem?" card on receipt rides only.
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { RECEIPT_PROBLEM_REASONS, RIDE_PROBLEM_REASONS, parseEuroInput } from "@/lib/settlement-view";
import { newWitnessPath, prepareReceiptImage, uploadWitnessPhoto, ReceiptImageError, IMAGE_UNREADABLE } from "@/lib/receipt-capture";
import type { ObjectionReasonCode } from "@/lib/settlement-api";
import { ChoiceChips, EuroInput } from "./controls";

type Reason = ObjectionReasonCode | "ride_not_happened" | "wrong_no_show";

export function ProblemDialog({
  rideId,
  receiptReasons,
  witness,
  onDone,
  triggerClassName,
}: {
  rideId: string;
  /** object-receipt is possible now (window open, or 30 days after settlement) */
  receiptReasons: boolean;
  /** was in the cab: may add a meter photo */
  witness: boolean;
  onDone: () => void;
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<Reason | null>(null);
  const [seen, setSeen] = useState("");
  const [inCab, setInCab] = useState<"yes" | "no" | null>(null);
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const options = [
    ...(receiptReasons ? RECEIPT_PROBLEM_REASONS.map((r) => ({ value: r.code as Reason, label: r.label })) : []),
    ...RIDE_PROBLEM_REASONS.map((r) => ({ value: r.code as Reason, label: r.label })),
  ];
  const isRide = reason === "ride_not_happened" || reason === "wrong_no_show";
  const seenCents = seen.trim() ? parseEuroInput(seen) : null;
  const seenOk = !seen.trim() || (seenCents !== null && seenCents > 0);

  const reset = () => {
    setReason(null);
    setSeen("");
    setInCab(null);
    setNote("");
    setPhoto(null);
    setError(null);
  };

  const send = async () => {
    if (!reason || !seenOk) return;
    setBusy(true);
    setError(null);
    try {
      if (isRide) {
        const label = RIDE_PROBLEM_REASONS.find((r) => r.code === reason)!.label;
        await api.openDispute(rideId, note.trim() ? `${label}: ${note.trim()}` : label);
      } else {
        let meterPhotoPath: string | undefined;
        if (photo && witness) {
          const prepared = await prepareReceiptImage(photo);
          meterPhotoPath = newWitnessPath(rideId);
          await uploadWitnessPhoto(prepared, meterPhotoPath);
          URL.revokeObjectURL(prepared.previewUrl);
        }
        await api.objectReceipt({
          ride_group_id: rideId,
          reason_code: reason as ObjectionReasonCode,
          ...(seenCents ? { seen_amount_cents: seenCents } : {}),
          ...(inCab ? { in_cab_until_end: inCab === "yes" } : {}),
          ...(meterPhotoPath ? { meter_photo_path: meterPhotoPath } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      }
      toast.success("Danke, wir schauen uns das an.");
      setOpen(false);
      reset();
      onDone();
    } catch (err) {
      setError(err instanceof ReceiptImageError ? err.message : (err as Error).message || IMAGE_UNREADABLE);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" className={triggerClassName}>
          Stimmt etwas nicht?
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl p-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display">Stimmt etwas nicht?</DialogTitle>
          <DialogDescription>Sag uns, was nicht passt. Wir prüfen es, bevor Geld fließt.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <ChoiceChips legend="Was ist los?" value={reason} options={options} onChange={setReason} />
          {reason && !isRide && (
            <>
              <EuroInput id="problem-seen" label="Welchen Betrag hast du gesehen?" large={false} value={seen} invalid={!seenOk} onChange={setSeen} />
              <ChoiceChips
                legend="Warst du bis zum Ende im Taxi?"
                value={inCab}
                options={[
                  { value: "yes", label: "Ja" },
                  { value: "no", label: "Nein" },
                ]}
                onChange={setInCab}
              />
              {witness && (
                <div className="space-y-1.5">
                  <label htmlFor="problem-photo" className="block text-sm font-semibold">
                    Foto vom Taxameter (optional)
                  </label>
                  <input
                    id="problem-photo"
                    type="file"
                    accept="image/*"
                    className="block min-h-11 w-full text-sm file:mr-3 file:min-h-11 file:rounded-full file:border-0 file:bg-secondary file:px-4 file:font-semibold"
                    onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
                  />
                </div>
              )}
            </>
          )}
          {reason && (
            <div className="space-y-1.5">
              <label htmlFor="problem-note" className="block text-sm font-semibold">
                Was sollen wir noch wissen? (optional)
              </label>
              <Textarea id="problem-note" className="text-base" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          )}
          {error && (
            <p className="text-sm font-semibold text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button onClick={send} disabled={!reason || !seenOk || busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Absenden
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
