// Admin review list of receipt rides (spec E.1). Ordered by urgency:
// escalated first, then the nearest of settle_due_at / hold_backstop_at /
// receipt_due_at. Before the blind read a card holds no declared values, no
// checks and no recommendation (settlementCard).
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
  return json({ items, counts, next_cursor: next, truncated: rows.length >= MAX_ROWS });
}));
