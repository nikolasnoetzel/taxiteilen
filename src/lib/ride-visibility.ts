// Which parts of the ride page still make sense for a ride's state.
// Pure helpers (unit-tested): the page passes status, departure and now.

/** Ride states in which the taxi is still to be ordered or on its way. */
const RUNNING_STATUSES = ["open", "locked", "initiator_needed"];
/** States in which a seat can still be booked (join-ride). */
const BOOKABLE_STATUSES = ["open", "locked"];
/** The "Taxi bestellen" card stays this long after departure (late pick-ups, delays). */
export const TAXI_CARD_GRACE_MS = 2 * 60 * 60_000;

/** "Taxi bestellen": members of a running ride, until shortly after departure. */
export function showTaxiOrderCard(input: {
  status: string;
  departureAt: string;
  activeMember: boolean;
  hasCompanies: boolean;
  now?: number;
}): boolean {
  if (!input.activeMember || !input.hasCompanies) return false;
  if (!RUNNING_STATUSES.includes(input.status)) return false;
  const now = input.now ?? Date.now();
  return now < new Date(input.departureAt).getTime() + TAXI_CARD_GRACE_MS;
}

/** "2 freie Plätze" in the member list: only while a seat can still be booked. */
export function showFreeSeats(input: { status: string; departureAt: string; seatsLeft: number; now?: number }): boolean {
  if (input.seatsLeft <= 0 || !BOOKABLE_STATUSES.includes(input.status)) return false;
  const now = input.now ?? Date.now();
  return now < new Date(input.departureAt).getTime();
}
