// Pure rules of process-email-queue (spec E.2/E.5), shared with vitest.

/** Upper bound of a per-message TTL: a week. */
export const MAX_MESSAGE_TTL_MINUTES = 7 * 24 * 60;

/** TTL of settlement notices to riders (E.5): their send starts the objection window. */
export const SETTLEMENT_NOTICE_TTL_MINUTES = 1440;

/**
 * Minutes a queued message may wait before it is dropped to the DLQ.
 * Only the transactional queue honours a per-message `ttl_minutes` (settlement
 * notices, 1440); auth mails always use their queue TTL, and a message without
 * (or with an invalid) `ttl_minutes` keeps the queue default exactly as before.
 */
export function messageTtlMinutes(
  queue: string,
  payload: { ttl_minutes?: unknown } | null | undefined,
  queueDefaults: Record<string, number>,
): number {
  const base = queueDefaults[queue];
  if (queue !== "transactional_emails") return base;
  const own = payload?.ttl_minutes;
  if (typeof own !== "number" || !Number.isInteger(own) || own <= 0) return base;
  return Math.min(own, MAX_MESSAGE_TTL_MINUTES);
}

export interface SettlementNotice {
  ride_group_id: string;
  kind: "receipt" | "amount";
  shown_amount_cents: number | null;
  /** ride_settlements.notice_generation when queued (absent: queued before the field existed, not checked) */
  generation?: number;
  /** v2 (amendment 8): the booking this rider notice is for and its announced top-up (0 = none) */
  payment_id?: string;
  topup_cents?: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The settlement notice of a queued message (E.5), or null. Validated: the payload is our own, but never trusted blindly. */
export function settlementNotice(payload: { notice?: unknown } | null | undefined): SettlementNotice | null {
  const n = payload?.notice as Record<string, unknown> | undefined;
  if (!n || typeof n !== "object") return null;
  if (typeof n.ride_group_id !== "string" || !UUID.test(n.ride_group_id)) return null;
  if (n.kind !== "receipt" && n.kind !== "amount") return null;
  const shown = n.shown_amount_cents;
  if (shown !== null && shown !== undefined && !(typeof shown === "number" && Number.isSafeInteger(shown) && shown > 0)) return null;
  const generation = n.generation;
  if (generation !== null && generation !== undefined && !(typeof generation === "number" && Number.isSafeInteger(generation) && generation >= 0)) {
    return null;
  }
  // Optional per-booking top-up figure: both or neither, else ignored (not the whole notice).
  const topup = typeof n.payment_id === "string" && UUID.test(n.payment_id) &&
      typeof n.topup_cents === "number" && Number.isSafeInteger(n.topup_cents) && n.topup_cents >= 0
    ? { payment_id: n.payment_id, topup_cents: n.topup_cents }
    : {};
  return {
    ride_group_id: n.ride_group_id, kind: n.kind, shown_amount_cents: (shown as number | null | undefined) ?? null,
    ...(typeof generation === "number" ? { generation } : {}),
    ...topup,
  };
}
