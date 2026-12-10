// Flight status lookup for the delay alerts. Provider-agnostic result; the
// provider is chosen by FLIGHT_API_PROVIDER (aerodatabox | aviationstack).
import { cfg } from "./config.ts";

export interface FlightStatus {
  scheduledArrival: string | null; // ISO, UTC
  estimatedArrival: string | null; // ISO, UTC (revised/predicted/actual)
  status: string;                  // provider status, lower-case
  cancelled: boolean;
}

export const FLIGHT_NUMBER_RE = /^[A-Z0-9]{2,3}[0-9]{1,4}[A-Z]?$/;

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

export async function fetchFlightStatus(
  flightNumber: string,
  arrivalIata: string,
  arrivalDateLocal: string, // YYYY-MM-DD (Europe/Berlin)
): Promise<FlightStatus | null> {
  const apiKey = cfg("FLIGHT_API_KEY");
  if (!apiKey) return null;
  const provider = (cfg("FLIGHT_API_PROVIDER") ?? "aerodatabox").toLowerCase();

  if (provider === "aviationstack") {
    const url = new URL("https://api.aviationstack.com/v1/flights");
    url.searchParams.set("access_key", apiKey);
    url.searchParams.set("flight_iata", flightNumber);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`aviationstack ${res.status}`);
    const body = await res.json();
    const flights = (body?.data ?? []) as Array<Record<string, any>>;
    const f = flights.find((x) =>
      x.arrival?.iata === arrivalIata && String(x.arrival?.scheduled ?? "").startsWith(arrivalDateLocal)
    ) ?? flights.find((x) => x.arrival?.iata === arrivalIata);
    if (!f) return null;
    const status = String(f.flight_status ?? "unknown").toLowerCase();
    return {
      scheduledArrival: toIso(f.arrival?.scheduled),
      estimatedArrival: toIso(f.arrival?.actual) ?? toIso(f.arrival?.estimated),
      status,
      cancelled: status === "cancelled",
    };
  }

  // AeroDataBox (RapidAPI)
  const url = `https://aerodatabox.p.rapidapi.com/flights/number/${encodeURIComponent(flightNumber)}/${arrivalDateLocal}?dateLocalRole=Arrival&withAircraftImage=false&withLocation=false`;
  const res = await fetch(url, {
    headers: { "X-RapidAPI-Key": apiKey, "X-RapidAPI-Host": "aerodatabox.p.rapidapi.com" },
  });
  if (res.status === 204 || res.status === 404) return null;
  if (!res.ok) throw new Error(`aerodatabox ${res.status}`);
  const flights = (await res.json()) as Array<Record<string, any>>;
  const f = flights.find((x) => x.arrival?.airport?.iata === arrivalIata);
  if (!f) return null;
  const a = f.arrival ?? {};
  const status = String(f.status ?? "unknown").toLowerCase();
  return {
    scheduledArrival: toIso(a.scheduledTime?.utc),
    estimatedArrival: toIso(a.runwayTime?.utc) ?? toIso(a.revisedTime?.utc) ?? toIso(a.predictedTime?.utc),
    status,
    cancelled: status.includes("cancel"),
  };
}
