// Signed links to the receipt image(s) of a receipt ride for its members
// (spec E.1, D.8). Who may look: the current initiator, riders whose seat is
// active (they sat in the cab), and late cancellers and no-shows whose seat
// is still paid: they pay their share of the real fare (and a possible
// Nachbelastung), so they see the receipt and may object. Links live 15
// minutes.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { isReceiptRide } from "../_shared/settlement-io.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNED_URL_SECONDS = 900;

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  const body = await req.json().catch(() => ({}));
  const rawRide = body?.ride_group_id;
  if (typeof rawRide !== "string" || !UUID.test(rawRide)) throw new ApiError("missing_fields");
  const rideId = rawRide.toLowerCase();

  const { data: group } = await admin.from("ride_groups").select("id, initiator_id, settlement_model").eq("id", rideId).maybeSingle();
  if (!group || !isReceiptRide(group)) throw new ApiError("not_a_member", 404);
  if (group.initiator_id !== user.id) {
    const { data: seats, error: seatError } = await admin.from("memberships").select("status")
      .eq("ride_group_id", rideId).eq("user_id", user.id).in("status", ["active", "no_show", "cancelled_late"]);
    if (seatError) throw new Error(`memberships read failed: ${seatError.message}`);
    const statuses = ((seats ?? []) as Array<{ status: string }>).map((m) => m.status);
    if (statuses.length === 0) throw new ApiError("not_a_member", 404);
    if (!statuses.includes("active")) {
      // no_show / cancelled_late: only while their seat is still paid on this ride
      const { count, error: payError } = await admin.from("payments").select("id", { count: "exact", head: true })
        .eq("ride_group_id", rideId).eq("user_id", user.id).not("status", "in", "(refunded,failed,requires_payment)");
      if (payError) throw new Error(`payments read failed: ${payError.message}`);
      if (!count) throw new ApiError("not_a_member", 404);
    }
  }

  const { data: receipts, error } = await admin.from("receipts").select("id, cab_index, storage_path, image_deleted_at")
    .eq("ride_group_id", rideId).eq("status", "active").order("cab_index");
  if (error) throw new Error(`receipts read failed: ${error.message}`);
  const images = [];
  for (const r of (receipts ?? []) as Array<{ id: string; cab_index: number; storage_path: string | null; image_deleted_at: string | null }>) {
    if (!r.storage_path || r.image_deleted_at) {
      images.push({ receipt_id: r.id, cab_index: r.cab_index, url: null, deleted: true });
      continue;
    }
    const { data: signed, error: signError } = await admin.storage.from("receipts").createSignedUrl(r.storage_path, SIGNED_URL_SECONDS);
    if (signError) throw new Error(`createSignedUrl failed: ${signError.message}`);
    images.push({ receipt_id: r.id, cab_index: r.cab_index, url: signed.signedUrl, deleted: false });
  }
  if (images.length === 0) throw new ApiError("no_receipt_yet", 409, "Es gibt noch keinen Beleg.");
  return json({ images, expires_in: SIGNED_URL_SECONDS });
}));
