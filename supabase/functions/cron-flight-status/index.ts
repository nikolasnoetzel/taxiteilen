// Flight delay watch (every 15 min). For airport → city rides departing in
// the next 18h, checks each member's flight and e-mails the OTHER members when
// it is ≥ 20 min late (again for every further 30 min) or cancelled — so the
// group can decide to wait or reorganise. No-op without FLIGHT_API_KEY.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, handler, json, requireCronSecret } from "../_shared/http.ts";
import { cfg } from "../_shared/config.ts";
import { fetchFlightStatus } from "../_shared/flights.ts";
import { loadGroup, loadProfiles, firstName } from "../_shared/rides.ts";
import { enqueueEmail, templates } from "../_shared/emails.ts";

const LOOKAHEAD_HOURS = 18;
const RECHECK_MINUTES = 14;
const DELAY_ALERT_MIN = 20;
const MAX_LOOKUPS_PER_RUN = 25;

const berlinDate = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date(iso));
const berlinTime = (iso: string) =>
  new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) + " Uhr";

serve(handler(async (req) => {
  const admin = adminClient();
  await requireCronSecret(req, admin);
  if (!cfg("FLIGHT_API_KEY")) return json({ skipped: "no_flight_api_key" });

  const now = Date.now();
  const { data: groups } = await admin
    .from("ride_groups")
    .select("id, departure_at, routes(hubs(code))")
    .eq("direction", "from_hub")
    .in("status", ["open", "initiator_needed", "locked"])
    .gt("departure_at", new Date(now - 2 * 3_600_000).toISOString())
    .lte("departure_at", new Date(now + LOOKAHEAD_HOURS * 3_600_000).toISOString());

  const results = { checked: 0, alerts: 0, errors: 0 };
  const recheckBefore = new Date(now - RECHECK_MINUTES * 60_000).toISOString();

  for (const g of groups ?? []) {
    if (results.checked >= MAX_LOOKUPS_PER_RUN) break;
    const hubCode = (g.routes as unknown as { hubs: { code: string } }).hubs.code;
    const { data: members } = await admin
      .from("memberships")
      .select("id, user_id, flight_number, flight_checked_at")
      .eq("ride_group_id", g.id)
      .eq("status", "active");
    const watched = (members ?? []).filter((m) =>
      m.flight_number && (!m.flight_checked_at || m.flight_checked_at < recheckBefore)
    );
    if (!watched.length) continue;

    let ctx: Awaited<ReturnType<typeof loadGroup>> | null = null;
    let profiles: Awaited<ReturnType<typeof loadProfiles>> | null = null;

    for (const m of watched) {
      if (results.checked >= MAX_LOOKUPS_PER_RUN) break;
      results.checked++;
      let status;
      try {
        status = await fetchFlightStatus(m.flight_number!, hubCode, berlinDate(g.departure_at));
      } catch (err) {
        results.errors++;
        console.error("flight lookup failed", m.flight_number, (err as Error).message);
        continue;
      }
      await admin.from("memberships").update({
        flight_checked_at: new Date().toISOString(),
        flight_scheduled_at: status?.scheduledArrival ?? null,
        flight_estimated_at: status?.estimatedArrival ?? null,
        flight_status: status ? status.status.slice(0, 40) : "not_found",
      }).eq("id", m.id);
      if (!status) continue;

      const delayMin = status.scheduledArrival && status.estimatedArrival
        ? Math.round((Date.parse(status.estimatedArrival) - Date.parse(status.scheduledArrival)) / 60_000)
        : 0;
      const alert = status.cancelled
        ? `flight_cancelled:${m.id}`
        : delayMin >= DELAY_ALERT_MIN
          ? `flight_delay:${m.id}:${Math.floor((delayMin - DELAY_ALERT_MIN) / 30)}`
          : null;
      if (!alert) continue;

      // Exactly-once per alert level (PK on ride_group_id + event)
      const { error: dup } = await admin.from("ride_group_events").insert({ ride_group_id: g.id, event: alert });
      if (dup) continue;

      ctx ??= await loadGroup(admin, g.id);
      profiles ??= await loadProfiles(admin, (members ?? []).map((x) => x.user_id));
      const riderName = firstName(profiles.get(m.user_id));
      const mail = status.cancelled
        ? templates.flight_cancelled(ctx.emailCtx, riderName, m.flight_number!)
        : templates.flight_delayed(
          ctx.emailCtx, riderName, m.flight_number!, delayMin,
          status.estimatedArrival ? berlinTime(status.estimatedArrival) : "unbekannt",
        );
      for (const other of members ?? []) {
        if (other.user_id === m.user_id) continue;
        const email = profiles.get(other.user_id)?.email;
        if (email) await enqueueEmail(admin, email, mail, status.cancelled ? "flight_cancelled" : "flight_delayed");
      }
      results.alerts++;
    }
  }
  return json(results);
}));
