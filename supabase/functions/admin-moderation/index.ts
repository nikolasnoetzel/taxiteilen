// Admin area "Moderation" (AGB § 6 Abs. 7, § 11, § 12). verify_jwt = true,
// admin only (profiles.is_admin); an admin never acts on their own account,
// nor on a sanction from a ride they were on (conflict_of_interest, 403): the
// strike's ride for a revocation, the rides of the warnings for a ban, the
// rides of the last 180 days' objections for an objection lock.
// POST { action, ... }:
//
//   lookup            { email | user_id }: account, warnings (active = not
//                     expired, not revoked), objection lock, future rides as
//                     initiator, the last sanction events
//   revoke_warning    { strike_id, reason }: "Verwarnung zurücknehmen"
//                     (revoke_strike; lifts a ban made by the warnings when its
//                     basis is gone, § 12 Abs. 3), mail warning_revoked
//   lift_ban          { user_id, reason }: "Sperre aufheben" (lift_account_ban),
//                     mail ban_lifted
//   objection_warning { user_id }: the warning mail of § 6 Abs. 7
//   objection_lock    { user_id, days 1..180, reason }: only after that
//                     warning; mail objection_lock_set (§ 11 Abs. 7)
//   objection_unlock  { user_id, reason }: mail objection_lock_lifted
//   dissolve_rides    { user_id, ride_group_id? }: future rides of a blocked
//                     initiator, full refunds (§ 12 Abs. 5, § 8 Abs. 7)
//   list_reports      open chat reports with the reported message
//   remove_message    { message_id, reason }: remove_chat_message, mails to
//                     the author (chat_message_removed) and the reporters
//   keep_message      { message_id, reason }: close the open reports, the
//                     message stays; mails to the reporters
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { adminClient, ApiError, handler, json, requireUser } from "../_shared/http.ts";
import { stripeClient } from "../_shared/stripe.ts";
import { loadGroup } from "../_shared/rides.ts";
import { dateLabelDe, departureLabel, enqueueEmail, sanctionTemplates, type WarningReason, warningReasonLabel } from "../_shared/emails.ts";
import { requireAdmin, requireNoConflictOfInterest } from "../_shared/settlement-io.ts";
import { dissolveBlockedInitiatorRides, warningExpiresAt, warningWindowStart } from "../_shared/sanctions.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = [
  "lookup", "revoke_warning", "lift_ban", "objection_warning", "objection_lock", "objection_unlock",
  "dissolve_rides", "list_reports", "remove_message", "keep_message",
] as const;
type Action = typeof ACTIONS[number];
/** § 6 Abs. 7: at most 180 days without objections in the app. */
const OBJECTION_LOCK_MAX_DAYS = 180;
const OBJECTION_WINDOW_DAYS = 180;
const DAY = 86_400_000;

const reasonRequired = () => new ApiError("reason_required", 400, "Bitte gib eine Begründung an.");
const ownAccount = () => new ApiError("own_account", 409, "Das betrifft dein eigenes Konto. Das entscheidet ein anderer Admin.");
const userNotFound = () => new ApiError("user_not_found", 404, "Dieses Konto gibt es nicht.");

function uuid(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
}

function reasonOf(body: Record<string, unknown>): string {
  const raw = typeof body.reason === "string" ? body.reason.replace(/\s+/g, " ").trim() : "";
  if (raw.length < 5) throw reasonRequired();
  return raw.slice(0, 1000);
}

interface Profile {
  user_id: string;
  email: string | null;
  full_name: string | null;
  blocked_at: string | null;
  deleted_at: string | null;
  is_admin: boolean | null;
}

async function profileOf(admin: SupabaseClient, userId: string): Promise<Profile> {
  const { data, error } = await admin.from("profiles")
    .select("user_id, email, full_name, blocked_at, deleted_at, is_admin").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`profiles read failed: ${error.message}`);
  if (!data) throw userNotFound();
  return data as Profile;
}

/** The account the action is about: never the admin's own. */
async function targetOf(admin: SupabaseClient, adminId: string, body: Record<string, unknown>): Promise<Profile> {
  const userId = uuid(body.user_id);
  if (!userId) throw new ApiError("missing_fields");
  if (userId === adminId) throw ownAccount();
  return await profileOf(admin, userId);
}

async function logEvent(admin: SupabaseClient, row: Record<string, unknown>): Promise<void> {
  const { error } = await admin.from("sanction_events").insert(row);
  if (error) console.error("sanction_events insert failed", { kind: row.kind, error: error.message });
}

/**
 * Separation of duties, as for chat moderation and dissolving rides: an admin
 * who was on a ride a sanction comes from (as initiator or with a membership)
 * does not decide about it; another admin does (requireNoConflictOfInterest
 * logs the refusal on that ride).
 */
async function requireNoConflictOnRides(
  admin: SupabaseClient,
  adminId: string,
  rideIds: Array<string | null | undefined>,
  action: string,
): Promise<void> {
  const ids = [...new Set(rideIds.filter((x): x is string => typeof x === "string" && x.length > 0))];
  if (ids.length === 0) return;
  const { data, error } = await admin.from("ride_groups").select("id, initiator_id").in("id", ids);
  if (error) throw new Error(`ride_groups read failed: ${error.message}`);
  for (const ride of (data ?? []) as Array<{ id: string; initiator_id: string | null }>) {
    await requireNoConflictOfInterest(admin, adminId, ride.id, ride.initiator_id ?? "", action);
  }
}

/** Rides of the account's warnings (not revoked): the basis of a ban. */
async function warningRides(admin: SupabaseClient, userId: string): Promise<string[]> {
  const { data, error } = await admin.from("strikes").select("ride_group_id").eq("user_id", userId).is("revoked_at", null);
  if (error) throw new Error(`strikes read failed: ${error.message}`);
  return ((data ?? []) as Array<{ ride_group_id: string | null }>).map((r) => r.ride_group_id).filter((x): x is string => Boolean(x));
}

/** Rides of the account's objections in the window of § 6 Abs. 7: the basis of an objection lock. */
async function objectionRides(admin: SupabaseClient, userId: string): Promise<string[]> {
  const since = new Date(Date.now() - OBJECTION_WINDOW_DAYS * DAY).toISOString();
  const { data, error } = await admin.from("receipt_objections").select("ride_group_id").eq("user_id", userId).gte("created_at", since);
  if (error) throw new Error(`receipt_objections read failed: ${error.message}`);
  return ((data ?? []) as Array<{ ride_group_id: string | null }>).map((r) => r.ride_group_id).filter((x): x is string => Boolean(x));
}

async function rideCtx(admin: SupabaseClient, rideId: string | null) {
  if (!rideId) return null;
  try {
    return await loadGroup(admin, rideId);
  } catch {
    return null;
  }
}

serve(handler(async (req) => {
  const user = await requireUser(req);
  const admin = adminClient();
  await requireAdmin(admin, user.id);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = body.action as Action;
  if (!ACTIONS.includes(action)) throw new ApiError("missing_fields");

  switch (action) {
    case "lookup": return json(await lookup(admin, user.id, body));
    case "revoke_warning": return json(await revokeWarning(admin, user.id, body));
    case "lift_ban": return json(await liftBan(admin, user.id, body));
    case "objection_warning": return json(await objectionWarning(admin, user.id, body));
    case "objection_lock": return json(await objectionLock(admin, user.id, body));
    case "objection_unlock": return json(await objectionUnlock(admin, user.id, body));
    case "dissolve_rides": return json(await dissolveRides(admin, user.id, body));
    case "list_reports": return json(await listReports(admin));
    case "remove_message": return json(await decideMessage(admin, user.id, body, true));
    case "keep_message": return json(await decideMessage(admin, user.id, body, false));
  }
}));

// ---------------------------------------------------------------------------
// Account: warnings, ban, objection lock, future rides
// ---------------------------------------------------------------------------

async function lookup(admin: SupabaseClient, adminId: string, body: Record<string, unknown>) {
  let userId = uuid(body.user_id);
  if (!userId) {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!email.includes("@")) throw new ApiError("missing_fields");
    const { data, error } = await admin.from("profiles").select("user_id").eq("email", email).limit(1);
    if (error) throw new Error(`profiles read failed: ${error.message}`);
    userId = ((data ?? [])[0] as { user_id?: string } | undefined)?.user_id ?? null;
    if (!userId) throw userNotFound();
  }
  const profile = await profileOf(admin, userId);

  const { data: strikes, error: strikesError } = await admin.from("strikes")
    .select("id, reason, ride_group_id, created_at, revoked_at, revoke_reason")
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(50);
  if (strikesError) throw new Error(`strikes read failed: ${strikesError.message}`);
  const windowStart = warningWindowStart().getTime();
  const warnings = ((strikes ?? []) as Array<Record<string, string | null>>).map((s) => {
    const created = new Date(s.created_at as string);
    return {
      id: s.id,
      reason: s.reason,
      reason_label: warningReasonLabel(String(s.reason)),
      ride_group_id: s.ride_group_id,
      created_at: s.created_at,
      expires_at: warningExpiresAt(created).toISOString(),
      revoked_at: s.revoked_at,
      revoke_reason: s.revoke_reason,
      active: !s.revoked_at && created.getTime() > windowStart,
    };
  });

  const { data: priv } = await admin.from("profile_settlement_private")
    .select("objections_suspended_until, objection_warning_sent_at").eq("user_id", userId).maybeSingle();
  const since = new Date(Date.now() - OBJECTION_WINDOW_DAYS * DAY).toISOString();
  const { count: rejected } = await admin.from("receipt_objections").select("id", { count: "exact", head: true })
    .eq("user_id", userId).eq("status", "rejected").gte("resolved_at", since);
  const { count: objections } = await admin.from("receipt_objections").select("id", { count: "exact", head: true })
    .eq("user_id", userId).gte("created_at", since);

  const { data: rides, error: ridesError } = await admin.from("ride_groups")
    .select("id, departure_at, status, settlement_model")
    .eq("initiator_id", userId).in("status", ["open", "locked", "initiator_needed"])
    .gt("departure_at", new Date().toISOString()).order("departure_at", { ascending: true }).limit(50);
  if (ridesError) throw new Error(`ride_groups read failed: ${ridesError.message}`);
  const futureRides = [];
  for (const r of (rides ?? []) as Array<{ id: string; departure_at: string; status: string; settlement_model: string | null }>) {
    const ctx = await rideCtx(admin, r.id);
    futureRides.push({ ...r, route_name: ctx?.routeName ?? null });
  }

  const { data: events } = await admin.from("sanction_events").select("kind, reason, created_at, ride_group_id")
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(20);

  // § 12 Abs. 3: a ban the warnings no longer carry (one had expired or was
  // revoked when it began, e.g. a ban from before the 12-month rule) is for an
  // admin to lift; revoke_strike lifts only bans the trigger logged itself.
  let banBasisGone = false;
  if (profile.blocked_at && !profile.deleted_at) {
    const blockedAt = Date.parse(profile.blocked_at);
    const fraud = warnings.some((w) => w.reason === "receipt_fraud" && !w.revoked_at && Date.parse(String(w.created_at)) <= blockedAt);
    const { data: atBan, error: countError } = await admin.rpc("active_strike_count", { p_user: userId, p_at: profile.blocked_at });
    if (countError) throw new Error(`active_strike_count failed: ${countError.message}`);
    banBasisGone = !fraud && Number(atBan ?? 0) < 3 && warnings.filter((w) => w.active).length < 3;
  }

  const p = priv as { objections_suspended_until?: string | null; objection_warning_sent_at?: string | null } | null;
  const suspendedUntil = p?.objections_suspended_until ?? null;
  return {
    user: {
      user_id: profile.user_id,
      email: profile.email,
      full_name: profile.full_name,
      blocked_at: profile.blocked_at,
      deleted_at: profile.deleted_at,
      is_admin: Boolean(profile.is_admin),
      own: profile.user_id === adminId,
    },
    warnings,
    active_count: warnings.filter((w) => w.active).length,
    ban_basis_gone: banBasisGone,
    objections: {
      suspended_until: suspendedUntil && Date.parse(suspendedUntil) > Date.now() ? suspendedUntil : null,
      warning_sent_at: p?.objection_warning_sent_at ?? null,
      rejected_180d: rejected ?? 0,
      total_180d: objections ?? 0,
    },
    future_rides: futureRides,
    events: events ?? [],
  };
}

async function revokeWarning(admin: SupabaseClient, adminId: string, body: Record<string, unknown>) {
  const strikeId = uuid(body.strike_id);
  if (!strikeId) throw new ApiError("missing_fields");
  const reason = reasonOf(body);
  const { data: row } = await admin.from("strikes").select("user_id, ride_group_id").eq("id", strikeId).maybeSingle();
  const owner = (row as { user_id?: string } | null)?.user_id;
  if (!owner) throw new ApiError("warning_not_found", 404, "Diese Verwarnung gibt es nicht.");
  if (owner === adminId) throw ownAccount();
  await requireNoConflictOnRides(admin, adminId, [(row as { ride_group_id?: string | null }).ride_group_id], "revoke_warning");

  const { data, error } = await admin.rpc("revoke_strike", { p_strike: strikeId, p_admin: adminId, p_reason: reason });
  if (error) throw new Error(`revoke_strike failed: ${error.message}`);
  const r = data as {
    applied: boolean; user_id: string; reason: WarningReason; ride_group_id: string | null;
    active_count: number; blocked: boolean; ban_lifted: boolean; ban_basis_gone: boolean;
  };
  if (!r.applied) throw new ApiError("warning_already_revoked", 409, "Diese Verwarnung ist schon zurückgenommen.");

  const profile = await profileOf(admin, r.user_id);
  if (profile.email && !profile.deleted_at) {
    const ctx = await rideCtx(admin, r.ride_group_id);
    await enqueueEmail(admin, profile.email, sanctionTemplates.warning_revoked({
      reason: r.reason, ride: ctx?.emailCtx ?? null, note: reason, activeCount: r.active_count,
      banLifted: r.ban_lifted, stillBlocked: r.blocked,
    }), "warning_revoked", { userId: r.user_id });
  }
  return {
    ok: true, active_count: r.active_count, blocked: r.blocked, ban_lifted: r.ban_lifted, ban_basis_gone: r.ban_basis_gone,
  };
}

async function liftBan(admin: SupabaseClient, adminId: string, body: Record<string, unknown>) {
  const target = await targetOf(admin, adminId, body);
  const reason = reasonOf(body);
  await requireNoConflictOnRides(admin, adminId, await warningRides(admin, target.user_id), "lift_ban");
  const { data, error } = await admin.rpc("lift_account_ban", { p_user: target.user_id, p_admin: adminId, p_reason: reason });
  if (error) throw new Error(`lift_account_ban failed: ${error.message}`);
  const r = data as { applied: boolean; reason?: string; active_count?: number };
  if (!r.applied) {
    if (r.reason === "account_deleted") throw new ApiError("account_deleted", 409, "Dieses Konto ist gelöscht.");
    throw new ApiError("account_not_blocked", 409, "Dieses Konto ist nicht gesperrt.");
  }
  if (target.email) {
    await enqueueEmail(admin, target.email, sanctionTemplates.ban_lifted(reason), "ban_lifted", { userId: target.user_id });
  }
  return { ok: true, active_count: r.active_count ?? null };
}

async function objectionWarning(admin: SupabaseClient, adminId: string, body: Record<string, unknown>) {
  const target = await targetOf(admin, adminId, body);
  if (!target.email || target.deleted_at) throw userNotFound();
  await requireNoConflictOnRides(admin, adminId, await objectionRides(admin, target.user_id), "objection_warning");
  const now = new Date().toISOString();
  const queued = await enqueueEmail(admin, target.email, sanctionTemplates.objection_warning(OBJECTION_LOCK_MAX_DAYS),
    "objection_warning", { userId: target.user_id });
  if (!queued) throw new ApiError("email_failed", 503, "Die E-Mail konnte gerade nicht verschickt werden. Bitte versuch es noch einmal.");
  const { error } = await admin.from("profile_settlement_private")
    .upsert({ user_id: target.user_id, objection_warning_sent_at: now, updated_at: now }, { onConflict: "user_id" });
  if (error) throw new Error(`profile_settlement_private upsert failed: ${error.message}`);
  await logEvent(admin, { user_id: target.user_id, kind: "objection_warning_sent", actor_id: adminId });
  return { ok: true, warning_sent_at: now };
}

async function objectionLock(admin: SupabaseClient, adminId: string, body: Record<string, unknown>) {
  const target = await targetOf(admin, adminId, body);
  const days = body.days;
  if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > OBJECTION_LOCK_MAX_DAYS) {
    throw new ApiError("days_invalid", 400, `Bitte gib 1 bis ${OBJECTION_LOCK_MAX_DAYS} Tage an.`);
  }
  const reason = reasonOf(body);
  await requireNoConflictOnRides(admin, adminId, await objectionRides(admin, target.user_id), "objection_lock");
  const { data: priv } = await admin.from("profile_settlement_private")
    .select("objection_warning_sent_at").eq("user_id", target.user_id).maybeSingle();
  if (!(priv as { objection_warning_sent_at?: string | null } | null)?.objection_warning_sent_at) {
    throw new ApiError("objection_warning_required", 409, "Eine Einspruchssperre geht erst nach der Warn-Mail (AGB § 6 Abs. 7).");
  }
  const now = new Date();
  const until = new Date(now.getTime() + days * DAY).toISOString();
  const { error } = await admin.from("profile_settlement_private")
    .upsert({ user_id: target.user_id, objections_suspended_until: until, updated_at: now.toISOString() }, { onConflict: "user_id" });
  if (error) throw new Error(`profile_settlement_private upsert failed: ${error.message}`);
  await logEvent(admin, { user_id: target.user_id, kind: "objection_lock_set", actor_id: adminId, reason, payload: { days, until } });
  if (target.email && !target.deleted_at) {
    await enqueueEmail(admin, target.email, sanctionTemplates.objection_lock_set(dateLabelDe(until), days, reason),
      "objection_lock_set", { userId: target.user_id });
  }
  return { ok: true, suspended_until: until };
}

async function objectionUnlock(admin: SupabaseClient, adminId: string, body: Record<string, unknown>) {
  const target = await targetOf(admin, adminId, body);
  const reason = reasonOf(body);
  await requireNoConflictOnRides(admin, adminId, await objectionRides(admin, target.user_id), "objection_unlock");
  const { data: priv } = await admin.from("profile_settlement_private")
    .select("objections_suspended_until").eq("user_id", target.user_id).maybeSingle();
  const until = (priv as { objections_suspended_until?: string | null } | null)?.objections_suspended_until;
  if (!until || Date.parse(until) <= Date.now()) throw new ApiError("objections_not_locked", 409, "Einsprüche sind für dieses Konto nicht gesperrt.");
  const { error } = await admin.from("profile_settlement_private")
    .update({ objections_suspended_until: null, updated_at: new Date().toISOString() }).eq("user_id", target.user_id);
  if (error) throw new Error(`profile_settlement_private update failed: ${error.message}`);
  await logEvent(admin, { user_id: target.user_id, kind: "objection_lock_lifted", actor_id: adminId, reason });
  if (target.email && !target.deleted_at) {
    await enqueueEmail(admin, target.email, sanctionTemplates.objection_lock_lifted(reason), "objection_lock_lifted", { userId: target.user_id });
  }
  return { ok: true };
}

async function dissolveRides(admin: SupabaseClient, adminId: string, body: Record<string, unknown>) {
  const target = await targetOf(admin, adminId, body);
  if (!target.blocked_at || target.deleted_at) {
    throw new ApiError("account_not_blocked", 409, "Dieses Konto ist nicht gesperrt.");
  }
  const rideId = body.ride_group_id == null ? null : uuid(body.ride_group_id);
  if (body.ride_group_id != null && !rideId) throw new ApiError("missing_fields");
  if (rideId) await requireNoConflictOfInterest(admin, adminId, rideId, target.user_id, "dissolve_blocked_initiator");
  const r = await dissolveBlockedInitiatorRides(admin, await stripeClient(), {
    userId: target.user_id, rideGroupId: rideId ?? undefined, actor: { kind: "admin", id: adminId },
  });
  return { ok: true, dissolved: r.dissolved.length, failed: r.failed.length };
}

// ---------------------------------------------------------------------------
// Group chat: reports, remove or keep (§ 11 Abs. 4 to 7)
// ---------------------------------------------------------------------------

async function listReports(admin: SupabaseClient) {
  const { data: reports, error } = await admin.from("chat_message_reports")
    .select("id, message_id, ride_group_id, reporter_id, reason_code, note, created_at")
    .eq("status", "open").order("created_at", { ascending: true }).limit(100);
  if (error) throw new Error(`chat_message_reports read failed: ${error.message}`);
  const rows = (reports ?? []) as Array<{
    id: string; message_id: string; ride_group_id: string; reporter_id: string; reason_code: string; note: string | null; created_at: string;
  }>;
  if (rows.length === 0) return { messages: [] };

  const messageIds = [...new Set(rows.map((r) => r.message_id))];
  const { data: messages, error: messagesError } = await admin.from("chat_messages")
    .select("id, ride_group_id, user_id, message, created_at, removed_at").in("id", messageIds);
  if (messagesError) throw new Error(`chat_messages read failed: ${messagesError.message}`);
  const byId = new Map(((messages ?? []) as Array<Record<string, string | null>>).map((m) => [m.id as string, m]));
  const people = [...new Set([...rows.map((r) => r.reporter_id), ...[...byId.values()].map((m) => m.user_id as string)])];
  const { data: profiles } = await admin.from("profiles").select("user_id, full_name, email").in("user_id", people);
  const who = new Map(((profiles ?? []) as Array<{ user_id: string; full_name: string | null; email: string | null }>)
    .map((p) => [p.user_id, { name: p.full_name, email: p.email }]));
  const routes = new Map<string, string | null>();
  for (const rideId of new Set(rows.map((r) => r.ride_group_id))) routes.set(rideId, (await rideCtx(admin, rideId))?.routeName ?? null);

  return {
    messages: messageIds.map((id) => {
      const m = byId.get(id);
      const own = rows.filter((r) => r.message_id === id);
      return {
        message_id: id,
        ride_group_id: own[0].ride_group_id,
        route_name: routes.get(own[0].ride_group_id) ?? null,
        text: m?.message ?? null,
        sent_at: m?.created_at ?? null,
        removed: Boolean(m?.removed_at),
        author: m ? { user_id: m.user_id, ...(who.get(m.user_id as string) ?? { name: null, email: null }) } : null,
        reports: own.map((r) => ({
          id: r.id, reason_code: r.reason_code, note: r.note, created_at: r.created_at,
          reporter: { user_id: r.reporter_id, ...(who.get(r.reporter_id) ?? { name: null, email: null }) },
        })),
      };
    }),
  };
}

async function decideMessage(admin: SupabaseClient, adminId: string, body: Record<string, unknown>, remove: boolean) {
  const messageId = uuid(body.message_id);
  if (!messageId) throw new ApiError("missing_fields");
  const reason = reasonOf(body);
  const { data: msg, error } = await admin.from("chat_messages")
    .select("id, ride_group_id, user_id, created_at, removed_at").eq("id", messageId).maybeSingle();
  if (error) throw new Error(`chat_messages read failed: ${error.message}`);
  const m = msg as { id: string; ride_group_id: string; user_id: string; created_at: string; removed_at: string | null } | null;
  if (!m) throw new ApiError("message_not_found", 404, "Diese Nachricht gibt es nicht mehr.");
  if (m.user_id === adminId) throw ownAccount();
  const ctx = await rideCtx(admin, m.ride_group_id);
  if (ctx) await requireNoConflictOfInterest(admin, adminId, m.ride_group_id, ctx.group.initiator_id, "chat_moderation");

  let reporterIds: string[];
  if (remove) {
    const { data, error: rpcError } = await admin.rpc("remove_chat_message", { p_message: messageId, p_admin: adminId, p_reason: reason });
    if (rpcError) throw new Error(`remove_chat_message failed: ${rpcError.message}`);
    const r = data as { applied: boolean; reason?: string };
    if (!r.applied) {
      if (r.reason === "already_removed") throw new ApiError("message_removed", 409, "Diese Nachricht ist schon entfernt.");
      throw new ApiError("message_not_found", 404, "Diese Nachricht gibt es nicht mehr.");
    }
    const { data: closed } = await admin.from("chat_message_reports").select("reporter_id")
      .eq("message_id", messageId).eq("status", "removed");
    reporterIds = ((closed ?? []) as Array<{ reporter_id: string }>).map((x) => x.reporter_id);
  } else {
    if (m.removed_at) throw new ApiError("message_removed", 409, "Diese Nachricht ist schon entfernt.");
    const { data: closed, error: closeError } = await admin.from("chat_message_reports")
      .update({ status: "kept", decided_by: adminId, decided_at: new Date().toISOString(), decision_reason: reason })
      .eq("message_id", messageId).eq("status", "open").select("reporter_id");
    if (closeError) throw new Error(`chat_message_reports update failed: ${closeError.message}`);
    reporterIds = ((closed ?? []) as Array<{ reporter_id: string }>).map((x) => x.reporter_id);
    if (reporterIds.length === 0) throw new ApiError("report_not_found", 409, "Zu dieser Nachricht ist keine Meldung mehr offen.");
    await logEvent(admin, {
      user_id: m.user_id, kind: "chat_report_kept", ride_group_id: m.ride_group_id, actor_id: adminId, reason,
      payload: { message_id: messageId, reports_closed: reporterIds.length },
    });
  }

  if (ctx) {
    const ids = [...new Set([...(remove ? [m.user_id] : []), ...reporterIds])];
    const { data: profiles } = await admin.from("profiles").select("user_id, email, deleted_at").in("user_id", ids);
    const mailOf = new Map(((profiles ?? []) as Array<{ user_id: string; email: string | null; deleted_at: string | null }>)
      .filter((p) => p.email && !p.deleted_at).map((p) => [p.user_id, p.email as string]));
    const author = mailOf.get(m.user_id);
    if (remove && author) {
      await enqueueEmail(admin, author, sanctionTemplates.chat_message_removed(ctx.emailCtx, departureLabel(m.created_at), reason),
        "chat_message_removed", { userId: m.user_id });
    }
    for (const reporterId of new Set(reporterIds)) {
      const to = mailOf.get(reporterId);
      if (to) {
        await enqueueEmail(admin, to, sanctionTemplates.chat_report_decided(ctx.emailCtx, remove, reason),
          "chat_report_decided", { userId: reporterId });
      }
    }
  }
  return { ok: true, reports_closed: reporterIds.length };
}
