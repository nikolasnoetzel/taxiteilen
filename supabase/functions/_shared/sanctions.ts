// Verwarnungen und Sperren (AGB § 11 Abs. 7, § 12). One way to record a
// warning (strikes row), so every warning gets its mail (§ 12 Abs. 2) and a
// ban that it starts dissolves the initiator's future rides (§ 12 Abs. 5).
//
// The count and the ban itself live in the database (trigger
// block_after_three_strikes, migration 20261220100000_sanctions_moderation):
// only warnings of the last 12 months that are not revoked count; the third
// one bans, a receipt fraud bans at once.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import type { Stripe } from "./stripe.ts";
import { siteUrl } from "./config.ts";
import { dissolveRide } from "./money.ts";
import { loadGroup } from "./rides.ts";
import {
  dateLabelDe,
  enqueueEmail,
  type RideEmailContext,
  sanctionTemplates,
  type SettlementAlertKind,
  settlementTemplates,
  type WarningReason,
} from "./emails.ts";
import { adminAlertAddress, type ActorKind } from "./settlement-io.ts";
import { dissolveReceiptRide } from "./settlement-flow.ts";

/** § 12 Abs. 3: a warning expires this many months after it was given. */
export const WARNING_EXPIRY_MONTHS = 12;
/** Ride statuses of a ride that has not taken place yet and can be dissolved (§ 12 Abs. 5). */
const FUTURE_RIDE_STATUSES = ["open", "locked"];

export type { WarningReason };

/** Start of the counting window: warnings created after this still count. */
export function warningWindowStart(now = new Date()): Date {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - WARNING_EXPIRY_MONTHS);
  return d;
}

/** When a warning given at `createdAt` expires. */
export function warningExpiresAt(createdAt: Date): Date {
  const d = new Date(createdAt.getTime());
  d.setUTCMonth(d.getUTCMonth() + WARNING_EXPIRY_MONTHS);
  return d;
}

/** Warnings that count now: not expired, not revoked (mirror of public.active_strike_count). */
export async function activeWarningCount(admin: SupabaseClient, userId: string): Promise<number | null> {
  const { count, error } = await admin.from("strikes").select("id", { count: "exact", head: true })
    .eq("user_id", userId).is("revoked_at", null).gt("created_at", warningWindowStart().toISOString());
  if (error) {
    console.error("active warning count failed", { user: userId, error: error.message });
    return null;
  }
  return count ?? 0;
}

async function profileState(admin: SupabaseClient, userId: string) {
  const { data, error } = await admin.from("profiles").select("email, blocked_at, deleted_at").eq("user_id", userId).maybeSingle();
  if (error) console.error("profile read failed (sanctions)", { user: userId, error: error.message });
  return (data ?? null) as { email: string | null; blocked_at: string | null; deleted_at: string | null } | null;
}

async function rideContext(admin: SupabaseClient, rideId: string | null): Promise<RideEmailContext | null> {
  if (!rideId) return null;
  try {
    return (await loadGroup(admin, rideId)).emailCtx;
  } catch {
    return null;
  }
}

export interface WarningInput {
  userId: string;
  rideGroupId: string | null;
  reason: WarningReason;
  /** decided by a fixed rule without staff review (§ 11 Abs. 5 Buchstabe b): late cancel, unpaid top-up */
  automated: boolean;
  /** to dissolve the future rides at once when this warning bans (otherwise cron-lock-rides does it) */
  stripe?: Stripe | null;
}

export interface WarningResult {
  /** the strikes row was inserted by this call */
  recorded: boolean;
  /** a warning of this kind for this ride existed already (unique index) */
  duplicate: boolean;
  activeCount: number | null;
  /** this warning started the ban */
  bannedNow: boolean;
  /** the warning mail was queued */
  mailed: boolean;
}

/**
 * Records a warning (§ 12 Abs. 1) and tells the user (§ 12 Abs. 2, § 11 Abs. 7).
 * Never throws: the decision that caused the warning has happened already; a
 * failure is logged and alerted so an admin can add it by hand.
 */
export async function recordWarning(admin: SupabaseClient, input: WarningInput): Promise<WarningResult> {
  const result: WarningResult = { recorded: false, duplicate: false, activeCount: null, bannedNow: false, mailed: false };
  try {
    const before = await profileState(admin, input.userId);
    const { data: row, error } = await admin.from("strikes")
      .insert({ user_id: input.userId, ride_group_id: input.rideGroupId, reason: input.reason })
      .select("id, created_at").maybeSingle();
    if (error?.code === "23505") {
      result.duplicate = true;
      return result;
    }
    if (error || !row) {
      console.error("warning not recorded, add it by hand", { user: input.userId, ride: input.rideGroupId, reason: input.reason, error: error?.message });
      await moderationAlert(admin, "other", [
        `Verwarnung (${input.reason}) für Nutzer ${input.userId.slice(0, 8)} konnte nicht eingetragen werden. Bitte von Hand nachtragen.`,
      ]);
      return result;
    }
    result.recorded = true;
    const after = await profileState(admin, input.userId);
    // Did this strike start the ban? The trigger logs 'ban_started' with the
    // strike's id only when its own UPDATE ... WHERE blocked_at IS NULL hit
    // the row, so two warnings at the same time never both count as the ban.
    const strikeId = (row as { id?: string }).id ?? null;
    if (strikeId) {
      const { data: started, error: startedError } = await admin.from("sanction_events").select("id")
        .eq("strike_id", strikeId).eq("kind", "ban_started").limit(1);
      if (startedError) console.error("ban_started read failed", { user: input.userId, error: startedError.message });
      result.bannedNow = (started ?? []).length > 0;
    }
    result.activeCount = await activeWarningCount(admin, input.userId);

    const to = after?.email ?? before?.email ?? null;
    if (to && !after?.deleted_at) {
      const createdAt = new Date((row as { created_at?: string }).created_at ?? Date.now());
      result.mailed = await enqueueEmail(admin, to, sanctionTemplates.warning_issued({
        reason: input.reason,
        ride: await rideContext(admin, input.rideGroupId),
        automated: input.automated,
        activeCount: result.activeCount,
        bannedNow: result.bannedNow,
        blocked: Boolean(after?.blocked_at),
        expiresLabel: dateLabelDe(warningExpiresAt(createdAt).toISOString()),
      }), "warning_issued", { userId: input.userId });
    }
    if (!result.mailed) {
      console.error("warning mail not queued", { user: input.userId, reason: input.reason });
    }

    if (result.bannedNow) {
      let dissolved: DissolveSweepResult | null = null;
      if (input.stripe) {
        dissolved = await dissolveBlockedInitiatorRides(admin, input.stripe, { userId: input.userId, actor: { kind: "system" } });
      }
      await moderationAlert(admin, "account_banned", [
        `Konto ${input.userId.slice(0, 8)} gesperrt (Verwarnung: ${input.reason}${input.rideGroupId ? `, Fahrt ${input.rideGroupId.slice(0, 8)}` : ""}).`,
        dissolved
          ? `Künftige Fahrten als Initiator aufgelöst: ${dissolved.dissolved.length}${dissolved.failed.length ? `, fehlgeschlagen: ${dissolved.failed.length}` : ""}.`
          : "Künftige Fahrten als Initiator löst cron-lock-rides beim nächsten Lauf auf.",
      ]);
    }
  } catch (err) {
    console.error("recordWarning failed", { user: input.userId, reason: input.reason, error: (err as Error).message });
  }
  return result;
}

export interface DissolveSweepResult {
  dissolved: string[];
  failed: string[];
}

/**
 * § 12 Abs. 5, § 8 Abs. 7: rides of a blocked initiator that have not taken
 * place yet are dissolved, every rider is refunded in full (the existing
 * dissolve path: void the receipt settlement first, then dissolveRide).
 * Without `userId` (cron-lock-rides): only bans the warning trigger started
 * (sanction_events 'ban_started' at profiles.blocked_at). A ban from before
 * the 12-month rule or one set by hand may lack its basis (§ 12 Abs. 3): an
 * admin reviews it and dissolves with the "dissolve_rides" action.
 * With `userId`: that account, whatever started the ban (recordWarning,
 * admin-moderation). With `rideGroupId`: only that ride (admin-moderation).
 */
export async function dissolveBlockedInitiatorRides(
  admin: SupabaseClient,
  stripe: Stripe,
  opts: { userId?: string; rideGroupId?: string; actor: { kind: ActorKind; id?: string | null } },
): Promise<DissolveSweepResult> {
  const out: DissolveSweepResult = { dissolved: [], failed: [] };
  let blockedQuery = admin.from("profiles").select("user_id, blocked_at").not("blocked_at", "is", null).is("deleted_at", null);
  if (opts.userId) blockedQuery = blockedQuery.eq("user_id", opts.userId);
  const { data: blocked, error: blockedError } = await blockedQuery;
  if (blockedError) throw new Error(`profiles read failed (blocked initiators): ${blockedError.message}`);
  let blockedRows = (blocked ?? []) as Array<{ user_id: string; blocked_at: string }>;
  if (!opts.userId && blockedRows.length > 0) {
    const { data: started, error: startedError } = await admin.from("sanction_events").select("user_id, created_at")
      .eq("kind", "ban_started").in("user_id", blockedRows.map((p) => p.user_id));
    if (startedError) throw new Error(`sanction_events read failed (blocked initiators): ${startedError.message}`);
    const byTrigger = new Set(((started ?? []) as Array<{ user_id: string; created_at: string }>)
      .map((e) => `${e.user_id}|${Date.parse(e.created_at)}`));
    blockedRows = blockedRows.filter((p) => byTrigger.has(`${p.user_id}|${Date.parse(p.blocked_at)}`));
  }
  const ids = blockedRows.map((p) => p.user_id);
  if (ids.length === 0) return out;

  let rideQuery = admin.from("ride_groups").select("id, initiator_id, settlement_model")
    .in("initiator_id", ids).in("status", FUTURE_RIDE_STATUSES).gt("departure_at", new Date().toISOString());
  if (opts.rideGroupId) rideQuery = rideQuery.eq("id", opts.rideGroupId);
  const { data: rides, error: ridesError } = await rideQuery;
  if (ridesError) throw new Error(`ride_groups read failed (blocked initiators): ${ridesError.message}`);

  for (const ride of (rides ?? []) as Array<{ id: string; initiator_id: string; settlement_model?: string | null }>) {
    try {
      const r = ride.settlement_model === "receipt"
        ? await dissolveReceiptRide(admin, stripe, ride.id, "initiator_blocked", opts.actor, { fromStatuses: FUTURE_RIDE_STATUSES })
        : await dissolveRide(admin, stripe, ride.id, "initiator_blocked", { fromStatuses: FUTURE_RIDE_STATUSES });
      if (r.cancelledNow) {
        out.dissolved.push(ride.id);
        const { error } = await admin.from("sanction_events").insert({
          user_id: ride.initiator_id, kind: "rides_dissolved", ride_group_id: ride.id, actor_id: opts.actor.id ?? null,
          payload: { refunded: r.refunded.length, failed: r.failed.length, already_transferred: r.alreadyTransferred.length },
        });
        if (error) console.error("sanction_events insert failed (rides_dissolved)", { ride: ride.id, error: error.message });
      } else if (r.blockedBy) {
        out.failed.push(ride.id);
      }
    } catch (err) {
      out.failed.push(ride.id);
      console.error("dissolve of a blocked initiator's ride failed, next run retries", { ride: ride.id, error: (err as Error).message });
    }
  }
  return out;
}

/** Admin alert pointing to the "Moderation" tab of the admin area. Never throws. */
export async function moderationAlert(admin: SupabaseClient, kind: SettlementAlertKind, lines: string[]): Promise<void> {
  try {
    const to = adminAlertAddress();
    if (!to) {
      console.warn("ADMIN_ALERT_EMAIL not configured, moderation alert only logged", { kind, lines });
      return;
    }
    await enqueueEmail(admin, to, settlementTemplates.admin_settlement_urgent(kind, lines, `${siteUrl()}/admin?tab=moderation`),
      "admin_moderation_alert");
  } catch (err) {
    console.error("moderation alert failed", { kind, error: (err as Error).message });
  }
}
