// What happened to a rider's money, for the Dashboard rows and RideDetail's
// "Deine Buchung" / "Deine letzte Buchung" cards.
import type { MembershipStatus, PaymentRow } from "@/integrations/supabase/types";

/**
 * - none: nothing was charged (no checkout, checkout not completed, or failed)
 * - paid: charged and the seat is still live (also once it was paid out to the initiator)
 * - refunded: the money went back to the card
 * - kept: retained under the cancellation rules (late cancel, no-show), or paid out after the seat ended
 * - processing: charged, the seat is gone, the refund or retention is still being booked
 */
export type MoneyOutcome = "none" | "paid" | "refunded" | "kept" | "processing";

/**
 * Read from the payment row, never from the membership alone: a late cancel
 * without a completed checkout charged nothing, and dissolves / won disputes
 * refund while the membership keeps cancelled_late or no_show.
 */
export function moneyOutcome(membership: MembershipStatus, payment: Pick<PaymentRow, "status"> | null): MoneyOutcome {
  const status = payment?.status;
  if (!status || status === "requires_payment" || status === "failed") return "none";
  if (status === "refunded") return "refunded";
  const live = membership === "active" || membership === "pending_payment";
  if (status === "retained" || (!live && (status === "transferred" || status === "transfer_failed"))) return "kept";
  // Paid, but the seat is gone: the refund or retention is still being booked
  if (!live) return "processing";
  return "paid";
}
