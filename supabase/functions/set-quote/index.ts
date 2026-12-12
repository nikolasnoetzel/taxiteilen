// The initiator enters the price the taxi dispatcher quoted (spec E.1, B.2
// "Quote prompt"). Riders see "Zugesagter Preis der Zentrale"; the receipt
// check amount_within_quote compares against it (G.2). Possible until
// departure + 30 minutes; the first entry plus one change.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup } from "../_shared/rides.ts";
import { RECEIPT_TOTAL_MAX_CENTS, RECEIPT_TOTAL_MIN_CENTS } from "../_shared/settlement.ts";
import { isReceiptRide, loadSettlement, markOnce, receiptGroup, transition, unmark } from "../_shared/settlement-io.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUOTE_AFTER_DEPARTURE_MIN = 30;

const closed = () => new ApiError("quote_closed", 409, "Den Preis der Zentrale kannst du jetzt nicht mehr ändern.");

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  const body = await req.json().catch(() => ({}));

  const rawRide = body?.ride_group_id;
  const quote = body?.quoted_fare_cents;
  if (typeof rawRide !== "string" || !UUID.test(rawRide)) throw new ApiError("missing_fields");
  if (typeof quote !== "number" || !Number.isSafeInteger(quote) || quote < RECEIPT_TOTAL_MIN_CENTS || quote > RECEIPT_TOTAL_MAX_CENTS) {
    throw new ApiError("receipt_amount_invalid", 400, "Bitte gib den Betrag so ein, wie er auf dem Beleg steht.");
  }
  const rideId = rawRide.toLowerCase();

  const ctx = await loadGroup(admin, rideId);
  const { group } = receiptGroup(ctx);
  if (!isReceiptRide(group)) throw closed();
  if (group.initiator_id !== user.id) throw new ApiError("not_initiator", 403);
  if (!["open", "locked"].includes(group.status)) throw closed();
  if (Date.now() > new Date(group.departure_at).getTime() + QUOTE_AFTER_DEPARTURE_MIN * 60_000) throw closed();
  const settlement = await loadSettlement(admin, rideId);
  if (!settlement || !["pending_ride", "awaiting_receipt"].includes(settlement.status) || settlement.receipts_count > 0) {
    throw closed();
  }
  if (group.quoted_fare_cents === quote) return json({ quoted_fare_cents: quote, repeated: true });

  // First entry, then one change (markers in ride_group_events).
  let marker = "quote_set";
  if (!(await markOnce(admin, rideId, marker))) {
    marker = "quote_changed";
    if (!(await markOnce(admin, rideId, marker))) throw closed();
  }
  const quotedAt = new Date().toISOString();
  const result = await transition(admin, rideId, [settlement.status], settlement.status,
    { quoted_fare_cents: quote }, { kind: "initiator", id: user.id }, settlement.version);
  if (!result.applied) {
    await unmark(admin, rideId, marker);
    throw closed();
  }
  const { error } = await admin.from("ride_groups").update({ quoted_fare_cents: quote, quoted_at: quotedAt }).eq("id", rideId);
  if (error) throw new Error(`ride_groups quote update failed: ${error.message}`);
  return json({ quoted_fare_cents: quote, quoted_at: quotedAt, change_left: marker === "quote_set" });
}));
