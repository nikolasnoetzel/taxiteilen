// Every 15 minutes ('2-59/15 * * * *'): retention of receipt data (spec H.4, E.1).
// 1. Rides settled or voided more than image_retention_days ago, with nothing
//    open (objection, dispute or chargeback, blocked refund, correction):
//    receipt images and witness meter photos are deleted from storage and the
//    free-text columns are purged (receipt_reviews note/taxi_number/company/
//    raw_output, receipt_objections note/initiator_response, decision_note).
//    Amounts, dates, codes, labels, check results, hashes and content keys
//    stay (tax retention). input_snapshot holds no free text (codes and
//    amounts only), so it stays as well. The taxi number the initiator typed
//    (receipts.declared_taxi_number) goes with the image.
// 2. Quarantine originals older than 45 min (so at the latest after 1 h with
//    this schedule) and objects in 'receipts' without a row that points to
//    them, older than 24 h, are deleted.
// 3. The image fingerprint (receipts.phash) is cleared once it is older than
//    phash_lookback_days: the duplicate search never looks further back.
// The ride purge marks receipt_retention_done, so frequent runs repeat nothing.
// With receipt_model_enabled = false there are no receipt rides: empty runs.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, handler, json, requireCronSecret } from "../_shared/http.ts";
import { loadSettlementConfig, markOnce } from "../_shared/settlement-io.ts";

const RIDES_PER_RUN = 200;
const OBJECTS_PER_RUN = 500;

serve(handler(async (req) => {
  const admin = adminClient();
  await requireCronSecret(req, admin);
  const config = await loadSettlementConfig(admin, 0);
  const result = { rides_purged: 0, images_deleted: 0, originals_deleted: 0, orphans_deleted: 0, phash_cleared: 0, errors: 0 };

  const { data: due, error } = await admin.rpc("receipt_retention_due", {
    p_days: config.image_retention_days, p_limit: RIDES_PER_RUN,
  });
  if (error) throw new Error(`receipt_retention_due failed: ${error.message}`);
  for (const row of (due ?? []) as Array<{ ride_group_id: string }>) {
    try {
      result.images_deleted += await purgeRide(admin, row.ride_group_id);
      result.rides_purged++;
    } catch (err) {
      result.errors++;
      console.error("cron-receipt-retention: ride failed", { ride: row.ride_group_id, error: (err as Error).message });
    }
  }

  const phashCutoff = new Date(Date.now() - config.phash_lookback_days * 86_400_000).toISOString();
  const { data: cleared, error: phashError } = await admin.from("receipts").update({ phash: null })
    .lt("uploaded_at", phashCutoff).not("phash", "is", null).select("id");
  if (phashError) {
    result.errors++;
    console.error("cron-receipt-retention: phash purge failed", { error: phashError.message });
  } else {
    result.phash_cleared = (cleared ?? []).length;
  }

  const { data: orphans, error: orphanError } = await admin.rpc("receipt_storage_orphans", { p_limit: OBJECTS_PER_RUN });
  if (orphanError) {
    console.error("cron-receipt-retention: orphan lookup failed", { error: orphanError.message });
    result.errors++;
  } else {
    const byBucket = new Map<string, string[]>();
    for (const o of (orphans ?? []) as Array<{ bucket_id: string; name: string }>) {
      byBucket.set(o.bucket_id, [...(byBucket.get(o.bucket_id) ?? []), o.name]);
    }
    for (const [bucket, names] of byBucket) {
      const removed = await removeObjects(admin, bucket, names);
      if (bucket === "receipt-originals") result.originals_deleted += removed;
      else result.orphans_deleted += removed;
    }
  }
  return json(result);
}));

/** Deletes the images of one ride and purges its free text; returns the number of deleted objects. */
async function purgeRide(admin: SupabaseClient, rideId: string): Promise<number> {
  const [receipts, attestations, objections] = await Promise.all([
    admin.from("receipts").select("id, storage_path").eq("ride_group_id", rideId).not("storage_path", "is", null),
    admin.from("rider_attestations").select("user_id, meter_photo_path").eq("ride_group_id", rideId)
      .not("meter_photo_path", "is", null),
    admin.from("receipt_objections").select("id, meter_photo_path").eq("ride_group_id", rideId)
      .not("meter_photo_path", "is", null),
  ]);
  for (const r of [receipts, attestations, objections]) {
    if (r.error) throw new Error(`retention read failed: ${r.error.message}`);
  }
  const paths = [
    ...((receipts.data ?? []) as Array<{ storage_path: string }>).map((r) => r.storage_path),
    ...((attestations.data ?? []) as Array<{ meter_photo_path: string }>).map((a) => a.meter_photo_path),
    ...((objections.data ?? []) as Array<{ meter_photo_path: string }>).map((o) => o.meter_photo_path),
  ];
  // Storage first: a row that still points to a deleted object is harmless,
  // an object without a row would only be found again as an orphan.
  const removed = paths.length ? await removeObjects(admin, "receipts", paths, true) : 0;

  const now = new Date().toISOString();
  const updates = [
    admin.from("receipts").update({ storage_path: null, image_deleted_at: now })
      .eq("ride_group_id", rideId).not("storage_path", "is", null),
    admin.from("receipts").update({ declared_taxi_number: null })
      .eq("ride_group_id", rideId).not("declared_taxi_number", "is", null),
    admin.from("rider_attestations").update({ meter_photo_path: null }).eq("ride_group_id", rideId),
    admin.from("receipt_objections").update({ meter_photo_path: null, note: null, initiator_response: null })
      .eq("ride_group_id", rideId),
    admin.from("receipt_reviews").update({ note: null, taxi_number: null, company: null, raw_output: null })
      .eq("ride_group_id", rideId),
    admin.from("ride_settlements").update({ decision_note: null }).eq("ride_group_id", rideId)
      .not("decision_note", "is", null),
  ];
  for (const r of await Promise.all(updates)) {
    if (r.error) throw new Error(`retention purge failed: ${r.error.message}`);
  }
  await markOnce(admin, rideId, "receipt_retention_done");
  return removed;
}

/** Storage remove in chunks; throws when `strict` and a chunk fails. */
async function removeObjects(admin: SupabaseClient, bucket: string, names: string[], strict = false): Promise<number> {
  let removed = 0;
  for (let i = 0; i < names.length; i += 100) {
    const chunk = names.slice(i, i + 100);
    const { data, error } = await admin.storage.from(bucket).remove(chunk);
    if (error) {
      if (strict) throw new Error(`storage remove failed: ${error.message}`);
      console.error("cron-receipt-retention: storage remove failed", { bucket, error: error.message });
      continue;
    }
    removed += (data ?? []).length;
  }
  return removed;
}
