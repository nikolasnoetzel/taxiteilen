// Admin-only (profiles.is_admin): lists open disputes with enough context to
// decide them — route, departure, reporter, and the group's payment summary.
// Reads run with the service role because dispute triage needs data (cancelled
// groups, foreign payments) that member-scoped RLS intentionally hides.
//
// `source` tells rider reports ('user') from the disputes stripe-webhook opens
// itself ('stripe_chargeback', 'stripe_partial_refund'): for those, raised_by
// (and so `reporter`) is the affected rider, not someone who wrote a report.
// A failed read is an error, never an empty list — "no open disputes" would
// hide paused payouts from the admin.
// Receipt rides (spec E.2): the group carries settlement_model and the
// settlement status, so the dispute card can link to the receipt card.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup, loadProfile, loadProfiles } from "../_shared/rides.ts";

interface DisputeRow {
  id: string;
  ride_group_id: string;
  raised_by: string;
  reason: string;
  status: string;
  source: "user" | "stripe_chargeback" | "stripe_partial_refund";
  created_at: string;
}

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();

  const caller = await loadProfile(admin, user.id);
  if (!caller.is_admin) throw new ApiError("forbidden", 403);

  const { data, error } = await admin
    .from("disputes")
    .select("id, ride_group_id, raised_by, reason, status, source, created_at")
    .eq("status", "open")
    .order("created_at", { ascending: true });
  if (error) throw new Error(`disputes read failed: ${error.message}`);
  const disputes = (data ?? []) as DisputeRow[];

  const reporterIds = [...new Set(disputes.map((d) => d.raised_by))];
  const reporters = await loadProfiles(admin, reporterIds);

  const result = [];
  for (const dispute of disputes) {
    let routeName = "Unbekannte Strecke";
    let group: Record<string, unknown> | null = null;
    try {
      const ctx = await loadGroup(admin, dispute.ride_group_id);
      routeName = ctx.routeName;
      group = {
        id: ctx.group.id,
        departure_at: ctx.group.departure_at,
        status: ctx.group.status,
        payout_due_at: ctx.group.payout_due_at,
        initiator_id: ctx.group.initiator_id,
        settlement_model: (ctx.group as { settlement_model?: string }).settlement_model ?? "fixed",
      };
      if (group.settlement_model === "receipt") {
        const { data: settlement, error: settlementError } = await admin
          .from("ride_settlements")
          .select("status, settle_due_at, hold_backstop_at, version")
          .eq("ride_group_id", ctx.group.id)
          .maybeSingle();
        if (settlementError) throw new Error(`ride_settlements read failed: ${settlementError.message}`);
        group.settlement = settlement ?? null;
      }
    } catch (err) {
      // Show the dispute anyway (its payments below still tell the money
      // side), but leave a trace: disputes are deleted with their ride, so
      // this is a failed read, not a missing ride.
      console.error("admin-list-disputes: ride lookup failed", {
        dispute: dispute.id, ride: dispute.ride_group_id, error: (err as Error).message,
      });
    }
    const { data: payments, error: paymentsError } = await admin
      .from("payments")
      .select("user_id, amount_cents, share_cents, status")
      .eq("ride_group_id", dispute.ride_group_id);
    // An empty list would read as "no money involved" in the admin tool
    if (paymentsError) throw new Error(`payments read failed: ${paymentsError.message}`);
    const reporter = reporters.get(dispute.raised_by);
    result.push({
      dispute,
      group,
      routeName,
      reporter: reporter
        ? { name: reporter.full_name, email: reporter.email, is_initiator: group?.initiator_id === dispute.raised_by }
        : null,
      payments: payments ?? [],
    });
  }

  return json({ disputes: result });
}));
