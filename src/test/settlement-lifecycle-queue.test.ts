// process-email-queue rules (spec E.2, E.5): per-message TTL for settlement
// notices only, and the notice that starts a rider's objection window.
import { describe, expect, it } from "vitest";
import {
  MAX_MESSAGE_TTL_MINUTES,
  messageTtlMinutes,
  SETTLEMENT_NOTICE_TTL_MINUTES,
  settlementNotice,
} from "../../supabase/functions/_shared/email-queue";

const DEFAULTS = { auth_emails: 15, transactional_emails: 60 };
const ID = "6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10";

describe("messageTtlMinutes", () => {
  it("keeps the queue default for every mail without its own TTL (unchanged behaviour)", () => {
    expect(messageTtlMinutes("transactional_emails", { to: "a@b.de" } as never, DEFAULTS)).toBe(60);
    expect(messageTtlMinutes("transactional_emails", null, DEFAULTS)).toBe(60);
    expect(messageTtlMinutes("auth_emails", {}, DEFAULTS)).toBe(15);
  });

  it("gives settlement notices a day", () => {
    expect(SETTLEMENT_NOTICE_TTL_MINUTES).toBe(1440);
    expect(messageTtlMinutes("transactional_emails", { ttl_minutes: 1440 }, DEFAULTS)).toBe(1440);
  });

  it("never lets auth mails live longer", () => {
    expect(messageTtlMinutes("auth_emails", { ttl_minutes: 1440 }, DEFAULTS)).toBe(15);
  });

  it("ignores invalid values and caps at a week", () => {
    for (const bad of [0, -5, 1.5, "1440", null, Number.NaN]) {
      expect(messageTtlMinutes("transactional_emails", { ttl_minutes: bad }, DEFAULTS)).toBe(60);
    }
    expect(messageTtlMinutes("transactional_emails", { ttl_minutes: 10 ** 9 }, DEFAULTS)).toBe(MAX_MESSAGE_TTL_MINUTES);
  });
});

describe("settlementNotice", () => {
  it("reads a valid notice", () => {
    expect(settlementNotice({ notice: { ride_group_id: ID, kind: "receipt", shown_amount_cents: 3750 } }))
      .toEqual({ ride_group_id: ID, kind: "receipt", shown_amount_cents: 3750 });
    expect(settlementNotice({ notice: { ride_group_id: ID, kind: "amount" } }))
      .toEqual({ ride_group_id: ID, kind: "amount", shown_amount_cents: null });
  });

  it("is null for ordinary mails and anything malformed", () => {
    expect(settlementNotice({})).toBeNull();
    expect(settlementNotice(null)).toBeNull();
    expect(settlementNotice({ notice: "x" })).toBeNull();
    expect(settlementNotice({ notice: { ride_group_id: "nope", kind: "receipt" } })).toBeNull();
    expect(settlementNotice({ notice: { ride_group_id: ID, kind: "other" } })).toBeNull();
    expect(settlementNotice({ notice: { ride_group_id: ID, kind: "amount", shown_amount_cents: -1 } })).toBeNull();
    expect(settlementNotice({ notice: { ride_group_id: ID, kind: "amount", shown_amount_cents: 12.5 } })).toBeNull();
  });
});
