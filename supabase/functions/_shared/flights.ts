// Flight status lookup for the delay alerts. Provider-agnostic result; the
// provider is chosen by FLIGHT_API_PROVIDER (aerodatabox | aviationstack).
import { cfg } from "./config.ts";

export interface FlightStatus {
  scheduledArrival: string | null; // ISO, UTC
  estimatedArrival: string | null; // ISO, UTC (revised/predicted/actual)
  status: string;                  // provider status, lower-case
  cancelled: boolean;
}

/** Provider answered with an HTTP error (or an error body). */
export class FlightLookupError extends Error {
  constructor(readonly provider: string, readonly httpStatus: number) {
    super(`${provider} ${httpStatus}`);
  }
}

/** Counts paid provider calls so the cron can keep to its budget. */
export interface CallMeter {
  calls: number;
}

export const FLIGHT_NUMBER_RE = /^[A-Z0-9]{2,3}[0-9]{1,4}[A-Z]?$/;

/** Only a definite cancellation counts — NOT AeroDataBox' "CanceledUncertain". */
const CANCELLED_STATUSES = new Set(["canceled", "cancelled"]);

/**
 * Provider status as stored on the membership (lower-case). AeroDataBox'
 * "CanceledUncertain" (no reliable data, maybe cancelled) is stored as
 * "uncertain": it must not read as a cancellation anywhere — the UI matches
 * on the substring "cancel".
 */
function normalizeStatus(raw: unknown): string {
  const status = String(raw ?? "unknown").toLowerCase();
  return status === "canceleduncertain" ? "uncertain" : status;
}

/** Nothing will change any more — the cron stops polling these. */
export const TERMINAL_FLIGHT_STATUSES: ReadonlySet<string> = new Set([
  "arrived", // aerodatabox
  "landed",  // aviationstack
  ...CANCELLED_STATUSES,
]);

/**
 * Which flight instance belongs to a pickup: the one whose scheduled arrival
 * lies between 12 h before and 6 h after the ride's departure. The window is
 * < 24 h, so at most one instance of a daily flight falls into it — the day
 * before or after never gets matched by accident.
 */
const WINDOW_BEFORE_MS = 12 * 3_600_000;
const WINDOW_AFTER_MS = 6 * 3_600_000;

export function normalizeFlightNumber(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.replace(/\s+/g, "").toUpperCase();
  return FLIGHT_NUMBER_RE.test(value) ? value : null;
}

/** "2026-12-10 14:05Z" / "2026-12-10T14:05:00+00:00" → ISO */
function toIso(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const d = new Date(value.replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** YYYY-MM-DD of an instant in Europe/Berlin (all hubs are German airports). */
function berlinDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date(ms));
}

/** The candidate arriving at the hub closest to the pickup, inside the window. */
function pickInstance<T>(
  flights: T[],
  pickupMs: number,
  arrivalIata: string,
  iataOf: (f: T) => unknown,
  scheduledOf: (f: T) => unknown,
): T | null {
  let best: T | null = null;
  let bestDistance = Infinity;
  for (const f of flights) {
    if (iataOf(f) !== arrivalIata) continue;
    const scheduled = toIso(scheduledOf(f));
    if (!scheduled) continue;
    const t = Date.parse(scheduled);
    if (t < pickupMs - WINDOW_BEFORE_MS || t > pickupMs + WINDOW_AFTER_MS) continue;
    const distance = Math.abs(t - pickupMs);
    if (distance < bestDistance) {
      best = f;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Status of `flightNumber` landing at `arrivalIata` for a pickup at
 * `pickupAt` (the ride's departure_at). null = no matching instance.
 * Throws FlightLookupError on provider errors.
 */
export async function fetchFlightStatus(
  flightNumber: string,
  arrivalIata: string,
  pickupAt: string, // ISO
  meter: CallMeter = { calls: 0 },
): Promise<FlightStatus | null> {
  const apiKey = cfg("FLIGHT_API_KEY");
  if (!apiKey) return null;
  const provider = (cfg("FLIGHT_API_PROVIDER") ?? "aerodatabox").toLowerCase();
  const pickupMs = Date.parse(pickupAt);
  if (Number.isNaN(pickupMs)) return null;

  if (provider === "aviationstack") {
    // Real-time feed: lists several recent instances of the number — only the
    // one inside the pickup window may be used, never "some other day".
    const url = new URL("https://api.aviationstack.com/v1/flights");
    url.searchParams.set("access_key", apiKey);
    url.searchParams.set("flight_iata", flightNumber);
    meter.calls++;
    const res = await fetch(url);
    if (!res.ok) {
      await res.body?.cancel();
      throw new FlightLookupError("aviationstack", res.status);
    }
    const body = await res.json();
    if (body?.error) throw new FlightLookupError("aviationstack", 502);
    const flights = (body?.data ?? []) as Array<Record<string, any>>;
    const f = pickInstance(flights, pickupMs, arrivalIata, (x) => x.arrival?.iata, (x) => x.arrival?.scheduled);
    if (!f) return null;
    const status = normalizeStatus(f.flight_status);
    return {
      scheduledArrival: toIso(f.arrival?.scheduled),
      estimatedArrival: toIso(f.arrival?.actual) ?? toIso(f.arrival?.estimated),
      status,
      cancelled: CANCELLED_STATUSES.has(status),
    };
  }

  // AeroDataBox (RapidAPI): one call per local arrival date. Ask for the
  // pickup's own date first; only if nothing fits the window, the one other
  // date the window touches (e.g. a 23:35 landing for a 00:20 pickup).
  const pickupDate = berlinDate(pickupMs);
  const otherDate = [berlinDate(pickupMs - WINDOW_BEFORE_MS), berlinDate(pickupMs + WINDOW_AFTER_MS)]
    .find((d) => d !== pickupDate);
  for (const date of otherDate ? [pickupDate, otherDate] : [pickupDate]) {
    const flights = await aeroDataBoxByArrivalDate(apiKey, flightNumber, date, meter);
    const f = pickInstance(flights, pickupMs, arrivalIata, (x) => x.arrival?.airport?.iata, (x) => x.arrival?.scheduledTime?.utc);
    if (!f) continue;
    const a = f.arrival ?? {};
    const status = normalizeStatus(f.status);
    return {
      scheduledArrival: toIso(a.scheduledTime?.utc),
      estimatedArrival: toIso(a.runwayTime?.utc) ?? toIso(a.revisedTime?.utc) ?? toIso(a.predictedTime?.utc),
      status,
      cancelled: CANCELLED_STATUSES.has(status),
    };
  }
  return null;
}

async function aeroDataBoxByArrivalDate(
  apiKey: string,
  flightNumber: string,
  dateLocal: string,
  meter: CallMeter,
): Promise<Array<Record<string, any>>> {
  const url = `https://aerodatabox.p.rapidapi.com/flights/number/${encodeURIComponent(flightNumber)}/${dateLocal}?dateLocalRole=Arrival&withAircraftImage=false&withLocation=false`;
  meter.calls++;
  const res = await fetch(url, {
    headers: { "X-RapidAPI-Key": apiKey, "X-RapidAPI-Host": "aerodatabox.p.rapidapi.com" },
  });
  if (res.status === 204 || res.status === 404) {
    await res.body?.cancel();
    return [];
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new FlightLookupError("aerodatabox", res.status);
  }
  const body = await res.json();
  return Array.isArray(body) ? body : [];
}
