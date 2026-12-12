// Flight delay watch (every 15 min). For airport → city rides departing in
// the next 18h, checks each member's flight and e-mails the OTHER members when
// it is ≥ 20 min late (again for every further 30 min) or cancelled — so the
// group can decide to wait or reorganise. No-op without FLIGHT_API_KEY.
//
// Budget: at most MAX_LOOKUPS_PER_RUN paid provider calls per run. Flights are
// taken stalest-first (flight_checked_at NULLS FIRST), so with more watched
// flights than budget every flight still gets its turn. Landed/cancelled
// flights are not polled again, unknown numbers only hourly.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, handler, json, requireCronSecret } from "../_shared/http.ts";
import { cfg } from "../_shared/config.ts";
import { CallMeter, fetchFlightStatus, FlightLookupError, FlightStatus, TERMINAL_FLIGHT_STATUSES } from "../_shared/flights.ts";
import { loadGroup, loadProfiles, firstName, GroupContext, ProfileRow } from "../_shared/rides.ts";
import { enqueueEmail, templates } from "../_shared/emails.ts";

const LOOKAHEAD_HOURS = 18;
const RECHECK_MINUTES = 14;
const NOT_FOUND_RECHECK_MINUTES = 59;
const DELAY_ALERT_MIN = 20;
const MAX_LOOKUPS_PER_RUN = 25;
const MAX_CANDIDATES = 500;

const berlinTime = (iso: string) =>
  new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) + " Uhr";

interface WatchedFlight {
  id: string;
  user_id: string;
  ride_group_id: string;
  flight_number: string;
  flight_status: string | null;
  flight_checked_at: string | null;
  ride_groups: { departure_at: string; routes: { hubs: { code: string } } };
}

interface GroupAudience {
  ctx: GroupContext;
  memberIds: string[];
  profiles: Map<string, ProfileRow>;
}

serve(handler(async (req) => {
  const admin = adminClient();
  await requireCronSecret(req, admin);
  if (!cfg("FLIGHT_API_KEY")) return json({ skipped: "no_flight_api_key" });

  const now = Date.now();
  const { data, error } = await admin
    .from("memberships")
    .select("id, user_id, ride_group_id, flight_number, flight_status, flight_checked_at, ride_groups!inner(departure_at, routes(hubs(code)))")
    .eq("status", "active")
    .not("flight_number", "is", null)
    // Terminal flights keep their old flight_checked_at and would otherwise
    // crowd the front of the stalest-first order.
    .or(`flight_status.is.null,flight_status.not.in.(${[...TERMINAL_FLIGHT_STATUSES].join(",")})`)
    .eq("ride_groups.direction", "from_hub")
    .in("ride_groups.status", ["open", "initiator_needed", "locked"])
    .gt("ride_groups.departure_at", new Date(now - 2 * 3_600_000).toISOString())
    .lte("ride_groups.departure_at", new Date(now + LOOKAHEAD_HOURS * 3_600_000).toISOString())
    .order("flight_checked_at", { ascending: true, nullsFirst: true })
    .order("id")
    .limit(MAX_CANDIDATES);
  if (error) throw error;

  const due = ((data ?? []) as unknown as WatchedFlight[]).filter((m) => {
    if (m.flight_status && TERMINAL_FLIGHT_STATUSES.has(m.flight_status)) return false;
    if (!m.flight_checked_at) return true;
    const wait = m.flight_status === "not_found" ? NOT_FOUND_RECHECK_MINUTES : RECHECK_MINUTES;
    return Date.parse(m.flight_checked_at) < now - wait * 60_000;
  });

  const results: { checked: number; lookups: number; alerts: number; errors: number; aborted?: string } =
    { checked: 0, lookups: 0, alerts: 0, errors: 0 };
  const meter: CallMeter = { calls: 0 };
  const audiences = new Map<string, GroupAudience>();

  for (const m of due) {
    if (meter.calls >= MAX_LOOKUPS_PER_RUN) break;
    results.checked++;
    const group = m.ride_groups;
    const checkedAt = new Date().toISOString();

    let status: FlightStatus | null;
    try {
      status = await fetchFlightStatus(m.flight_number, group.routes.hubs.code, group.departure_at, meter);
    } catch (err) {
      results.errors++;
      const httpStatus = err instanceof FlightLookupError ? err.httpStatus : 0;
      console.error("flight lookup failed", m.flight_number, (err as Error).message);
      // Key/quota problem: every further call would fail the same way.
      if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
        results.aborted = `provider_${httpStatus}`;
        break;
      }
      // Rejected number (other 4xx) → treat as unknown (hourly backoff);
      // transient (5xx/network) → retry after the normal interval. Either way
      // stamp the check so this flight goes to the back of the queue.
      const rejected = httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408;
      await admin.from("memberships")
        .update(rejected
          ? { flight_checked_at: checkedAt, flight_status: "not_found", flight_scheduled_at: null, flight_estimated_at: null }
          : { flight_checked_at: checkedAt })
        .eq("id", m.id)
        .eq("flight_number", m.flight_number);
      continue;
    }

    // Guard on the number: if the rider changed it meanwhile (set-flight),
    // this result belongs to the old flight and must neither be stored nor alerted.
    const { data: stored } = await admin.from("memberships").update({
      flight_checked_at: checkedAt,
      flight_scheduled_at: status?.scheduledArrival ?? null,
      flight_estimated_at: status?.estimatedArrival ?? null,
      flight_status: status ? status.status.slice(0, 40) : "not_found",
    })
      .eq("id", m.id)
      .eq("flight_number", m.flight_number)
      .eq("status", "active")
      .select("id");
    if (!status || !stored?.length) continue;

    const delayMin = status.scheduledArrival && status.estimatedArrival
      ? Math.round((Date.parse(status.estimatedArrival) - Date.parse(status.scheduledArrival)) / 60_000)
      : 0;
    // Keys include the flight number: after a rebooking the new flight gets
    // its own alerts instead of being muted by the old flight's markers.
    const alert = status.cancelled
      ? `flight_cancelled:${m.id}:${m.flight_number}`
      : delayMin >= DELAY_ALERT_MIN
        ? `flight_delay:${m.id}:${m.flight_number}:${Math.floor((delayMin - DELAY_ALERT_MIN) / 30)}`
        : null;
    if (!alert) continue;

    // Exactly-once per alert level (PK on ride_group_id + event)
    const { error: dup } = await admin.from("ride_group_events").insert({ ride_group_id: m.ride_group_id, event: alert });
    if (dup) continue;

    let audience = audiences.get(m.ride_group_id);
    if (!audience) {
      const { data: members } = await admin
        .from("memberships")
        .select("user_id")
        .eq("ride_group_id", m.ride_group_id)
        .eq("status", "active");
      const memberIds = (members ?? []).map((x: { user_id: string }) => x.user_id);
      audience = {
        ctx: await loadGroup(admin, m.ride_group_id),
        memberIds,
        profiles: await loadProfiles(admin, [...new Set([...memberIds, m.user_id])]),
      };
      audiences.set(m.ride_group_id, audience);
    }
    const riderName = firstName(audience.profiles.get(m.user_id));
    const mail = status.cancelled
      ? templates.flight_cancelled(audience.ctx.emailCtx, riderName, m.flight_number)
      : templates.flight_delayed(
        audience.ctx.emailCtx, riderName, m.flight_number, delayMin,
        status.estimatedArrival ? berlinTime(status.estimatedArrival) : "unbekannt",
      );
    for (const userId of audience.memberIds) {
      if (userId === m.user_id) continue;
      const email = audience.profiles.get(userId)?.email;
      if (email) {
        await enqueueEmail(admin, email, mail, status.cancelled ? "flight_cancelled" : "flight_delayed", { userId });
      }
    }
    results.alerts++;
  }
  results.lookups = meter.calls;
  return json(results);
}));
