// Signed link to one receipt image or witness meter photo for the admin
// review card (spec E.1). Signed per card on focus, valid 15 minutes.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { isWitnessPath } from "../_shared/receipt-image.ts";
import { requireAdmin } from "../_shared/settlement-io.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNED_URL_SECONDS = 900;

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  await requireAdmin(admin, user.id);
  const body = await req.json().catch(() => ({}));

  let path: string | null = null;
  if (typeof body?.receipt_id === "string" && UUID.test(body.receipt_id)) {
    const { data: receipt } = await admin.from("receipts").select("storage_path, image_deleted_at")
      .eq("id", body.receipt_id.toLowerCase()).maybeSingle();
    if (!receipt) throw new ApiError("no_receipt_yet", 404, "Es gibt noch keinen Beleg.");
    if (!receipt.storage_path || receipt.image_deleted_at) return json({ url: null, deleted: true });
    path = receipt.storage_path;
  } else if (typeof body?.path === "string" && typeof body?.ride_group_id === "string" &&
             isWitnessPath(body.path, body.ride_group_id.toLowerCase())) {
    path = body.path;
  } else if (typeof body?.drill_id === "string" && UUID.test(body.drill_id)) {
    const { data: drill } = await admin.from("review_drills").select("image_path").eq("id", body.drill_id.toLowerCase()).maybeSingle();
    if (!drill) throw new ApiError("no_receipt_yet", 404, "Es gibt noch keinen Beleg.");
    path = drill.image_path;
    await admin.from("review_drills").update({ shown_at: new Date().toISOString() }).eq("id", body.drill_id.toLowerCase())
      .is("shown_at", null);
  } else {
    throw new ApiError("missing_fields");
  }

  const { data: signed, error } = await admin.storage.from("receipts").createSignedUrl(path!, SIGNED_URL_SECONDS);
  if (error) throw new Error(`createSignedUrl failed: ${error.message}`);
  return json({ url: signed.signedUrl, expires_in: SIGNED_URL_SECONDS, deleted: false });
}));
