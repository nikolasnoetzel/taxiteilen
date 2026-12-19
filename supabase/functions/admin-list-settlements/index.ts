// Admin review list of receipt rides (spec E.1). Ordered by urgency:
// escalated first, then the nearest of settle_due_at / hold_backstop_at /
// receipt_due_at. Before the blind read a card holds no declared values, no
// checks and no recommendation (settlementCard). Section "topups" (D.4): the
// open Nachbelastungen (and succeeded ones with an open dispute), ordered by
// due date, with what is still owed to the initiator. Section "money"
// (payout decoupling): the last platform balance snapshot (verfügbar,
// gebunden, frei) and the items that wait for platform money (money_waits).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { loadGroup } from "../_shared/rides.ts";
import { SETTLEMENT_STATUSES, type SettlementStatus } from "../_shared/settlement.ts";
import { loadSettlementConfig, receiptGroup, requireAdmin, type SettlementRow } from "../_shared/settlement-io.ts";
import { settlementCard } from "../_shared/settlement-card.ts";

const DEFAULT_STATUSES: SettlementStatus[] = ["escalated", "in_review", "no_receipt_hold", "resubmit_requested", "extracting", "approved"];
const MAX_ROWS = 1000;

function urgency(row: SettlementRow): [number, number] {
  const deadlines = [row.settle_due_at, row.hold_backstop_at, row.status === "awaiting_receipt" ? row.receipt_due_at : null]
    .filter((d): d is string => !!d).map((d) => Date.parse(d));
  const nearest = deadlines.length ? Math.min(...deadlines) : Number.MAX_SAFE_INTEGER;
  return [row.status === "escalated" ? 0 : 1, nearest];
}

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  await requireAdmin(admin, user.id);
  const body = await req.json().catch(() => ({}));

  const requested = Array.isArray(body?.status)
    ? (body.status as unknown[]).filter((s): s is SettlementStatus => (SETTLEMENT_STATUSES as readonly unknown[]).includes(s))
    : [];
  const statuses = requested.length ? requested : DEFAULT_STATUSES;
  const limit = Math.min(100, Math.max(1, Number.isSafeInteger(body?.limit) ? body.limit : 25));
  const offset = typeof body?.cursor === "string" && /^\d{1,6}$/.test(body.cursor) ? Number(body.cursor) : 0;

  const { data, error } = await admin.from("ride_settlements").select("*").in("status", statuses).limit(MAX_ROWS);
  if (error) throw new Error(`ride_settlements read failed: ${error.message}`);
  const rows = ((data ?? []) as SettlementRow[]).sort((a, b) => {
    const [ga, da] = urgency(a);
    const [gb, db] = urgency(b);
    return ga - gb || da - db;
  });
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;

  const config = await loadSettlementConfig(admin);
  const page = rows.slice(offset, offset + limit);
  const items = [];
  for (const row of page) {
    try {
      const ctx = await loadGroup(admin, row.ride_group_id);
      const { group, durationMin } = receiptGroup(ctx);
      items.push(await settlementCard(admin, group, ctx.routeName, durationMin, row, config));
    } catch (err) {
      if (err instanceof ApiError) continue; // ride gone meanwhile
      throw err;
    }
  }
  const next = offset + limit < rows.length ? String(offset + limit) : null;
  return json({
    items, counts, next_cursor: next, truncated: rows.length >= MAX_ROWS,
    topups: await openTopups(admin), money: await platformMoney(admin),
  });
}));

const OPEN_TOPUP_STATUSES = ["scheduled", "processing", "action_required", "defaulted"];
const TOPUP_COLUMNS = "id, ride_group_id, user_id, amount_cents, share_cents, fee_cents, status, failure_code, decline_code, " +
  "offsession_attempts, due_at, reminders_sent, link_sent_at, dispute_status, version, created_at";

type Row = Record<string, unknown>;

/** D.4: the admin queue of top-ups. Table missing (migration not applied): empty. */
async function openTopups(admin: ReturnType<typeof adminClient>): Promise<Row[]> {
  const missing = (e: { code?: string } | null) => e?.code === "42P01" || e?.code === "PGRST205";
  const { data: open, error } = await admin.from("settlement_topups").select(TOPUP_COLUMNS)
    .in("status", OPEN_TOPUP_STATUSES).limit(500);
  if (error) {
    if (missing(error)) return [];
    throw new Error(`settlement_topups read failed: ${error.message}`);
  }
  const { data: disputed, error: dError } = await admin.from("settlement_topups").select(TOPUP_COLUMNS)
    .eq("status", "succeeded").eq("dispute_status", "open").limit(100);
  if (dError) throw new Error(`settlement_topups read failed: ${dError.message}`);
  const rows = [...(open ?? []), ...(disputed ?? [])] as unknown as Row[];
  if (!rows.length) return [];

  const ids = rows.map((r) => r.id as string);
  const rideIds = [...new Set(rows.map((r) => r.ride_group_id as string))];
  const userIds = [...new Set(rows.map((r) => r.user_id as string))];
  const [{ data: transfers, error: tError }, { data: rides, error: rError }, { data: profiles, error: pError }] = await Promise.all([
    admin.from("settlement_topup_transfers").select("topup_id, amount_cents, status").in("topup_id", ids),
    admin.from("ride_groups").select("id, direction, departure_at, routes(hubs(name), cities(name))").in("id", rideIds),
    admin.from("profiles").select("user_id, full_name").in("user_id", userIds),
  ]);
  if (tError) throw new Error(`settlement_topup_transfers read failed: ${tError.message}`);
  if (rError) throw new Error(`ride_groups read failed: ${rError.message}`);
  if (pError) throw new Error(`profiles read failed: ${pError.message}`);

  const sent = new Map<string, number>();
  for (const t of (transfers ?? []) as Array<{ topup_id: string; amount_cents: number; status: string }>) {
    if (t.status === "paid" || t.status === "pending") sent.set(t.topup_id, (sent.get(t.topup_id) ?? 0) + t.amount_cents);
  }
  const rideById = new Map(((rides ?? []) as Row[]).map((r) => [r.id as string, r]));
  const nameById = new Map(((profiles ?? []) as Array<{ user_id: string; full_name: string | null }>).map((p) => [p.user_id, p.full_name]));

  return rows.map((r) => {
    const ride = rideById.get(r.ride_group_id as string) ?? null;
    return {
      id: r.id,
      ride_group_id: r.ride_group_id,
      route: ride ? routeName(ride) : null,
      departure_at: ride?.departure_at ?? null,
      rider_name: nameById.get(r.user_id as string) ?? null,
      amount_cents: r.amount_cents,
      share_cents: r.share_cents,
      fee_cents: r.fee_cents,
      status: r.status,
      failure_code: r.failure_code,
      decline_code: r.decline_code,
      offsession_attempts: r.offsession_attempts,
      due_at: r.due_at,
      reminders_sent: r.reminders_sent,
      link_sent_at: r.link_sent_at,
      dispute_status: r.dispute_status,
      owed_to_initiator_cents: Math.max(0, (r.share_cents as number) - (sent.get(r.id as string) ?? 0)),
      version: r.version,
    };
  }).sort((a, b) => {
    const da = a.due_at ? Date.parse(a.due_at as string) : Number.MAX_SAFE_INTEGER;
    const db = b.due_at ? Date.parse(b.due_at as string) : Number.MAX_SAFE_INTEGER;
    return da - db;
  });
}

/**
 * The platform balance as cron-payout last saw it and the open waits (oldest
 * first). Tables missing (migration not applied): null.
 */
async function platformMoney(admin: ReturnType<typeof adminClient>): Promise<Row | null> {
  const missing = (e: { code?: string } | null) => e?.code === "42P01" || e?.code === "PGRST205";
  const [{ data: state, error: sError }, { data: waits, error: wError }] = await Promise.all([
    admin.from("platform_funds_state").select("last_available_cents, last_reserved_cents, last_checked_at").eq("id", 1).maybeSingle(),
    admin.from("money_waits").select("id, item_kind, item_id, ride_group_id, reason, amount_cents, expected_at, since, checks")
      .is("resolved_at", null).order("since", { ascending: true }).limit(200),
  ]);
  if (missing(sError) || missing(wError)) return null;
  if (sError) throw new Error(`platform_funds_state read failed: ${sError.message}`);
  if (wError) throw new Error(`money_waits read failed: ${wError.message}`);
  const rows = (waits ?? []) as Row[];
  const rideIds = [...new Set(rows.map((r) => r.ride_group_id as string))];
  const rideById = new Map<string, Row>();
  if (rideIds.length) {
    const { data: rides, error: rError } = await admin.from("ride_groups")
      .select("id, direction, departure_at, routes(hubs(name), cities(name))").in("id", rideIds);
    if (rError) throw new Error(`ride_groups read failed: ${rError.message}`);
    for (const r of (rides ?? []) as Row[]) rideById.set(r.id as string, r);
  }
  const st = (state ?? null) as { last_available_cents: number | null; last_reserved_cents: number | null; last_checked_at: string | null } | null;
  const available = st?.last_available_cents ?? null;
  const reserved = st?.last_reserved_cents ?? null;
  return {
    available_cents: available,
    reserved_cents: reserved,
    free_cents: available != null && reserved != null ? available - reserved : null,
    checked_at: st?.last_checked_at ?? null,
    waits: rows.map((w) => {
      const ride = rideById.get(w.ride_group_id as string) ?? null;
      return {
        id: w.id,
        item_kind: w.item_kind,
        item_id: w.item_id,
        ride_group_id: w.ride_group_id,
        route_label: ride ? routeName(ride) : null,
        departure_at: ride?.departure_at ?? null,
        reason: w.reason,
        amount_cents: w.amount_cents,
        expected_at: w.expected_at,
        since: w.since,
        checks: w.checks,
      };
    }),
  };
}

function routeName(ride: Row): string | null {
  const route = ride.routes as { hubs?: { name?: string }; cities?: { name?: string } } | null;
  const hub = route?.hubs?.name;
  const city = route?.cities?.name;
  if (!hub || !city) return null;
  return ride.direction === "to_hub" ? `${city} → ${hub}` : `${hub} → ${city}`;
}
