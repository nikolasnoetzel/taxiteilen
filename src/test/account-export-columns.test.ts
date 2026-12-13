// account-export: the column lists of the receipt-settlement part (review
// finding "account-export omits the user's settlement data"). The sim's
// mem-db returns whole rows, so what the export selects is checked here on
// the source; that every listed column exists is checked against the real
// schema by the PGlite harness.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SOURCE = readFileSync("supabase/functions/account-export/index.ts", "utf8");

/** table → the select() column lists the export uses on it. */
function selects(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const re = /\.from\("([a-z_]+)"\)\s*\.select\("([^"]*)"\)/g;
  for (const m of SOURCE.matchAll(re)) {
    const cols = m[2].replace(/\([^()]*(\([^()]*\))*[^()]*\)/g, "").split(",").map((c) => c.trim()).filter(Boolean);
    out.set(m[1], [...(out.get(m[1]) ?? []), ...cols]);
  }
  return out;
}

describe("account-export column lists", () => {
  const map = selects();

  it("selects explicit columns everywhere (no *)", () => {
    expect([...map.values()].flat()).not.toContain("*");
    expect(SOURCE).not.toMatch(/\.select\(\s*\)/);
  });

  it("payments carry the settlement columns (buffer, final share and fee, settlement refund)", () => {
    const cols = map.get("payments") ?? [];
    for (const c of [
      "amount_cents", "share_cents", "fee_cents", "buffer_cents", "final_share_cents", "final_fee_cents",
      "settlement_refund_cents", "settlement_refund_status", "settlement_refunded_at", "out_of_band_paid_cents",
    ]) expect(cols).toContain(c);
  });

  it("covers terms, ride confirmations, objections, receipts and own settlements", () => {
    for (const t of ["terms_acceptances", "rider_attestations", "receipt_objections", "receipts", "ride_settlements"]) {
      expect(map.get(t)?.length ?? 0).toBeGreaterThan(0);
    }
    expect(map.get("receipt_objections")).toEqual(expect.arrayContaining(["note", "initiator_response"]));
    expect(map.get("ride_groups")).toEqual(expect.arrayContaining(["settlement_model", "buffer_pct"]));
  });

  it("exports no file paths, image hashes, reviewer data or other people's ids from the receipt tables", () => {
    const forbidden = [
      "storage_path", "phash", "meter_photo_path", "image_path", "tse_public_key_hash", "uploaded_by", "user_id",
      "decided_by", "decision_note", "linked_payment_id", "id",
    ];
    for (const t of ["rider_attestations", "receipt_objections", "receipts", "ride_settlements", "terms_acceptances"]) {
      for (const c of map.get(t) ?? []) expect(forbidden, `${t}.${c}`).not.toContain(c);
    }
  });
});
