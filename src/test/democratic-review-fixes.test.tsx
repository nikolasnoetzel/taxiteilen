// Review fixes of the democratic settlement (rules version 2): the admin card
// built by the real settlementCard() drives AdminReceipts, platform funding
// of a capped top-up, resolved top-ups without budget, transfer keys per
// attempt, top-up chips, initiator counts, the not-notified rider text and
// the mail variants. Kiel: Richtpreis 160 EUR, 4 seats, buffer 20 %.
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() }, rpc: vi.fn() } }));

import { settlementTerms } from "@/lib/settlement";
import {
  chipOf,
  initiatorTopupText,
  isSettledPayment,
  receiptPrice,
  riderTopupState,
  settledMoneyText,
} from "@/lib/settlement-view";
import { settlementCard } from "../../supabase/functions/_shared/settlement-card";
import { needsPlatformFunding } from "../../supabase/functions/_shared/stripe-settlement";
import { topupResolvedForInitiator } from "../../supabase/functions/_shared/settlement";
import { topupTransferKey } from "../../supabase/functions/_shared/stripe-topup";
import { richtpreisFactor, settlementTemplates } from "../../supabase/functions/_shared/emails";

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
const kiel2 = settlementTerms(16000, 4);

describe("v2 Kiel numbers (20 % buffer)", () => {
  it("share 40,00, fee 6,00, buffer 9,20, today 55,20, expected 46,00", () => {
    expect(kiel2.rulesVersion).toBe(2);
    expect(kiel2.bufferPct).toBe(20);
    expect(receiptPrice(kiel2, 1)).toEqual({ todayCents: 5520, shareCents: 4000, feeCents: 600, bufferCents: 920, expectedCents: 4600 });
    expect([kiel2.rCapCents, kiel2.rMaxCents]).toEqual([19200, 24000]);
  });
});

// ---------------------------------------------------------------------------
// F13: settlementCard -> AdminReceipts
// ---------------------------------------------------------------------------

type Rows = Record<string, unknown>;

/** A chainable stand-in for the Supabase client: every builder method returns itself. */
function fakeAdmin(tables: Record<string, unknown[]>, rpcs: Record<string, unknown>) {
  const builder = (table: string) => {
    const rows = tables[table] ?? [];
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "in", "gte", "lte", "order", "limit", "is", "not", "filter"]) b[m] = () => b;
    b.maybeSingle = () => Promise.resolve({ data: rows[0] ?? null, error: null });
    b.single = () => Promise.resolve({ data: rows[0] ?? null, error: null });
    b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    return b;
  };
  return {
    from: (t: string) => builder(t),
    rpc: (name: string) => Promise.resolve({ data: rpcs[name] ?? [], error: null }),
  } as never;
}

const RIDE = "11111111-1111-4111-8111-111111111111";
const INITIATOR = "22222222-2222-4222-8222-222222222222";

function v2Group(): Rows {
  return {
    id: RIDE, initiator_id: INITIATOR, route_id: "r1", direction: "to_hub", vehicle_class: "standard",
    departure_at: "2026-12-10T08:00:00Z", quoted_fare_cents: null,
    settlement_model: "receipt", richtpreis_cents: 16000, fee_pct: 15, buffer_pct: 20, seat_cap_cents: 4800,
    seats_total: 4, seat_price_cents: 4000, settlement_rules_version: 2, topup_max_pct: 150, topup_min_cents: 100,
    fare_range_low_cents: 14000, fare_range_high_cents: 19000,
  };
}

function v2Settlement(declared: number): Rows {
  return {
    ride_group_id: RIDE, status: "in_review", richtpreis_cents: 16000, seats_total: 4, seat_cap_cents: 4800, r_cap_cents: 19200,
    rules_version: 2, r_max_cents: 24000, fare_low_cents: 14000, quoted_fare_cents: null,
    effective_departure_at: "2026-12-10T08:00:00Z", receipt_due_at: "2026-12-12T08:00:00Z",
    trip_shape: "single_cab", common_destination: true,
    declared_total_cents: declared, declared_tip_cents: 0, declared_private_extra_cents: 0, no_receipt_declared_reason: null,
    receipts_count: 1, submitted_at: "2026-12-10T10:00:00Z", rider_notified_at: null, amount_notified_at: null,
    shown_amount_cents: null, objection_deadline: null, settle_due_at: null, hold_started_at: null, hold_backstop_at: null,
    escalation_reasons: [], recommendation: null, approved_total_cents: null, approved_tip_cents: 0,
    approved_private_extra_cents: 0, approved_amount_cents: null, counted_amount_cents: null, final_seat_share_cents: null,
    decision: null, decided_by_kind: null, decided_by: null, decided_at: null, decision_reason_code: null,
    execution_started_at: null, refunds_done_at: null, transfers_done_at: null, settled_at: null, version: 3,
  };
}

const riders = [1, 2, 3].map((i) => ({
  membership_id: `m${i}`, payment_id: `p${i}`, user_id: `u${i}`, kind: "active", num_persons: 1, cancelled_at: null,
  payment_status: "succeeded", resold_persons: 0, capacity: 1, held_persons: 1, unassigned_excess: 0,
}));

async function realCard(declared: number, aboveCapHistory: number) {
  const earlier = Array.from({ length: aboveCapHistory }, () => ({ counted_amount_cents: 21000, r_cap_cents: 19200 }));
  const admin = fakeAdmin(
    {
      receipts: [],
      memberships: [{ num_persons: 1 }],
      payments: riders.map((r) => ({ id: r.payment_id, amount_cents: 5520 })),
      ride_groups: [{ id: "earlier-ride" }],
      ride_settlements: earlier,
    },
    { ride_resale_allocation: riders },
  );
  const config = { review_mode: "manual", legal_gate_version: 1, required_legal_gate: 1, phash_max_distance: 8, phash_lookback_days: 365, rule_set_version: 1 };
  return await settlementCard(admin, v2Group() as never, "Kiel → Hamburg Airport", 75, v2Settlement(declared) as never, config as never);
}

describe("F13: the real admin card carries the v2 fields", () => {
  it("rules_version, R_max, range, above-cap history and the top-up preview", async () => {
    const card = await realCard(21000, 3);
    expect(card.rules_version).toBe(2);
    expect(card.r_max_cents).toBe(24000);
    expect([card.fare_range_low_cents, card.fare_range_high_cents]).toEqual([14000, 19000]);
    expect(card.initiator_above_cap_180d).toBe(3);
    const preview = card.topups_preview as Array<{ amount_cents: number; persons: number }>;
    expect(preview).toHaveLength(3);
    // (210 - 192) / 4 = 4,50 share + 15 % fee 0,68 = 5,18 per seat
    expect(preview.map((t) => t.amount_cents)).toEqual([518, 518, 518]);
  });

  it("AdminReceipts shows the top-up confirmation, offers no 'Bis Puffergrenze' and shows the abuse context", async () => {
    const card = await realCard(21000, 3);
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { RevealedCard } = await import("@/components/settlement/AdminReceipts");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <RevealedCard card={card as never} onDecided={vi.fn()} startedAt={Date.now()} shortcut={null} />
      </QueryClientProvider>,
    );
    expect(screen.queryByText("Bis Puffergrenze")).toBeNull();
    expect(screen.getByText("Höchstens verteilt")).toBeTruthy();
    expect(screen.getByText("Spanne laut Recherche")).toBeTruthy();
    expect(screen.getByText("Initiator über Puffergrenze (180 Tage)")).toBeTruthy();
    fireEvent.click(screen.getByText("Freigeben"));
    const box = screen.getByTestId("topup-confirm");
    expect(plain(box.textContent ?? "")).toMatch(/Buchung 1 \(1 P\.\): 5,18 €/);
    expect(plain(box.textContent ?? "")).toMatch(/Nachbelastung bestätigen/);
  });

  it("above R_max the card offers 'Bis Höchstgrenze verteilen'", async () => {
    const card = await realCard(26000, 0);
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { RevealedCard } = await import("@/components/settlement/AdminReceipts");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <RevealedCard card={card as never} onDecided={vi.fn()} startedAt={Date.now()} shortcut={null} />
      </QueryClientProvider>,
    );
    expect(screen.getByText("Bis Höchstgrenze verteilen")).toBeTruthy();
    expect(screen.queryByText("Initiator über Puffergrenze (180 Tage)")).toBeNull();
  });

  // AGB § 6 Abs. 4: "Betrag anpassen" only with one of the reasons a to i.
  it("'Betrag anpassen' offers only the reasons a to i and saves nothing without one", async () => {
    const { ADJUST_REASON_CODES } = await import("@/lib/settlement");
    const real = await realCard(15000, 0);
    const card = {
      ...real,
      receipts: [{ id: "rc1", has_image: false, blind_read_done: true, blind_read: { amount_total_cents: 15000, tip_cents: 0, note: null } }],
    };
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { RevealedCard } = await import("@/components/settlement/AdminReceipts");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <RevealedCard card={card as never} onDecided={vi.fn()} startedAt={Date.now()} shortcut={null} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText("Betrag anpassen"));
    fireEvent.change(screen.getByLabelText("Betrag auf dem Beleg"), { target: { value: "140,00" } });
    const select = screen.getByLabelText("Grund") as HTMLSelectElement;
    const values = [...select.options].map((o) => o.value).filter(Boolean);
    expect(values).toEqual([...ADJUST_REASON_CODES]);
    expect([...select.options].map((o) => o.textContent?.slice(0, 2)).filter((l) => l !== "Gr"))
      .toEqual(["a)", "b)", "c)", "d)", "e)", "f)", "g)", "h)", "i)"]);
    expect(select.value).toBe("");
    const save = screen.getByText("Entscheidung speichern").closest("button")!;
    expect(save.disabled).toBe(true);
    fireEvent.change(select, { target: { value: "tip_removed" } });
    expect(save.disabled).toBe(false);
    expect(ADJUST_REASON_CODES).toHaveLength(9);
  });
});

// ---------------------------------------------------------------------------
// Money fixes
// ---------------------------------------------------------------------------

describe("F1: a capped or waived top-up share is funded from the platform balance", () => {
  it("F = 235 EUR, top-up capped to 0: base transfer 58,75 > charge 55,20 needs platform funding", () => {
    expect(needsPlatformFunding({
      topup_cents: 0, prior_refunded_cents: 0, platform_absorbed_cents: 0,
      amount_cents: 5520, final_share_cents: 5875, topup_share_cents: 0, settlement_refund_cents: 0,
    })).toBe(true);
    // the normal case: top-up share paid by the top-up, base within the charge
    expect(needsPlatformFunding({
      topup_cents: 1078, prior_refunded_cents: 0, platform_absorbed_cents: 0,
      amount_cents: 5520, final_share_cents: 5875, topup_share_cents: 937, settlement_refund_cents: 0,
    })).toBe(false);
  });
});

describe("F3: a defaulted top-up without advance budget is resolved once the shortfall is recorded", () => {
  it("shortfall recorded and no pending advance: resolved", () => {
    const t = { status: "defaulted" as const, share_cents: 1200 };
    expect(topupResolvedForInitiator(t, [], { advanceEnabled: true })).toBe(false);
    expect(topupResolvedForInitiator({ ...t, advance_shortfall_cents: 1200 }, [], { advanceEnabled: true })).toBe(true);
    expect(topupResolvedForInitiator({ ...t, advance_shortfall_cents: 240 },
      [{ kind: "advance", status: "pending", amount_cents: 960 } as never], { advanceEnabled: true })).toBe(false);
  });
});

describe("F7: a new transfer attempt gets a new idempotency key", () => {
  it("attempt 1 keeps the old key, later attempts are suffixed", () => {
    expect(topupTransferKey("advance", "t1")).toBe("topup-advance-t1");
    expect(topupTransferKey("advance", "t1", 1)).toBe("topup-advance-t1");
    expect(topupTransferKey("advance", "t1", 2)).toBe("topup-advance-t1-a2");
  });
});

// ---------------------------------------------------------------------------
// Rider and initiator views
// ---------------------------------------------------------------------------

describe("F27: top-up chips and the settled booking", () => {
  it("chips name the top-up, not a refund", () => {
    expect(plain(chipOf({ chip: "topup_open", due_at: null, amount_cents: 518 })!.label)).toBe("Nachzahlung offen: 5,18 €");
    expect(plain(chipOf({ chip: "topup_paid", due_at: null, amount_cents: 518 })!.label)).toBe("Nachgezahlt 5,18 €");
    expect(plain(chipOf({ chip: "topup_scheduled", due_at: null, amount_cents: 518 })!.label)).toBe("Nachbelastung angekündigt: 5,18 €");
    expect(chipOf({ chip: "topup_waived", due_at: null, amount_cents: null })!.label).toBe("Keine Nachzahlung");
    expect(chipOf({ chip: "topup_open", due_at: null, amount_cents: 518 })!.tone).toBe("amber");
  });

  it("a booking with an open top-up is not 'gezahlt'", () => {
    const p = { status: "succeeded", amount_cents: 5520, final_share_cents: 4500, final_fee_cents: 675, settlement_refund_cents: 0, settlement_refund_status: null } as never;
    expect(isSettledPayment(p)).toBe(true);
    expect(isSettledPayment(p, { status: "action_required" })).toBe(false);
    expect(plain(settledMoneyText(p, { status: "succeeded", amount_cents: 518 }))).toBe("55,20 € gezahlt, 5,18 € nachgezahlt");
  });
});

describe("F30: initiator top-up counts", () => {
  const base = { count: 2, total_cents: 900, collected_cents: 0, open_count: 1, transferred_cents: 0, advanced_cents: 0, owed_cents: 450 };

  it("waived is not paid, defaulted is listed, the past deadline and the advance promise disappear", () => {
    const text = plain(initiatorTopupText(
      { ...base, open_until: "2026-12-01T10:00:00Z", paid_count: 0, waived_count: 1, defaulted_count: 1, advanced_cents: 450 },
      { advanceEnabled: true, now: new Date("2026-12-17T10:00:00Z") },
    )!);
    expect(text).toMatch(/0 von 2 Mitfahrern haben nachgezahlt\./);
    expect(text).toMatch(/Eine Nachzahlung haben wir erlassen\./);
    expect(text).toMatch(/Eine Nachzahlung ist nach der Frist noch offen\./);
    expect(text).not.toMatch(/Frist bis/);
    expect(text).not.toMatch(/Zahlt jemand bis zur Frist nicht/);
    expect(text).toMatch(/4,50 € davon haben wir dir vorgestreckt\./);
  });

  it("singular for one rider", () => {
    const text = plain(initiatorTopupText(
      { ...base, count: 1, open_count: 0, owed_cents: 0, open_until: null, paid_count: 1, transferred_cents: 450 },
    )!);
    expect(text).toMatch(/1 von 1 Mitfahrer hat nachgezahlt\./);
  });
});

describe("F17: the amount notice never went out", () => {
  it("the rider text does not claim a failed charge and points to the receipt", () => {
    const s = riderTopupState({
      topup: { id: "t1", amount_cents: 1380, share_cents: 1200, fee_cents: 180, status: "action_required", due_at: "2026-12-30T10:00:00Z", paid_via: null, failure_code: "not_notified", payable: true },
    })!;
    expect(s.text).not.toMatch(/nicht geklappt/);
    expect(s.text).toMatch(/nichts abgebucht/);
    expect(s.text).toMatch(/Beleg/);
  });

  it("mail variants: not_notified explains, overdue has no date, all without dashes", () => {
    const ctx = { departureLabel: "Mi, 10.12.2026, 08:00", routeName: "Kiel → Hamburg Airport", groupId: RIDE } as never;
    const notNotified = settlementTemplates.topup_payment_required(ctx, "t1", 1380, "30.12.2026", "not_notified", RIDE);
    const overdue = settlementTemplates.topup_payment_required(ctx, "t1", 1380, "", "overdue", RIDE);
    const failed = settlementTemplates.topup_payment_required(ctx, "t1", 1380, "30.12.2026");
    const all = [notNotified, overdue, failed].map((m) => `${m.subject} ${m.html}`).join(" ");
    expect(`${notNotified.subject} ${notNotified.html}`).not.toMatch(/nicht geklappt/);
    expect(`${overdue.subject} ${overdue.html}`).not.toMatch(/bis 30\.12\.2026/);
    expect(plain(overdue.html)).toMatch(/so bald wie möglich/);
    expect(`${failed.html}`).toMatch(/nicht geklappt/);
    expect(all).not.toMatch(/—| – /);
  });

  it("F32: the factor of the automatic limit follows topup_max_pct", () => {
    expect(richtpreisFactor(150)).toBe("1,5");
    expect(richtpreisFactor(130)).toBe("1,3");
    expect(richtpreisFactor(125)).toBe("1,25");
  });
});

describe("F28/F16: price tables on phones and lists show today first", () => {
  it("SeatPriceTable scrolls sideways instead of clipping 'Höchstens'", async () => {
    const { SeatPriceTable } = await import("@/pages/seo/parts");
    const { SNAP_ROUTES } = await import("@/content/snapshot");
    const { container } = render(<SeatPriceTable pricing={SNAP_ROUTES[0].pricing} dir="to_hub" />);
    const wrap = container.firstElementChild as HTMLElement;
    expect(wrap.className).toContain("overflow-x-auto");
    expect(wrap.className).not.toContain("overflow-hidden");
    expect(screen.getByText("Höchstens")).toBeTruthy();
  });

  it("StickyRouteBar leads with what is paid today", async () => {
    const { MemoryRouter } = await import("react-router-dom");
    const { StickyRouteBar } = await import("@/components/seo/StickyRouteBar");
    const { SNAP_ROUTES } = await import("@/content/snapshot");
    const { receiptSeatPrice, formatEur } = await import("@/content/prices");
    const route = SNAP_ROUTES[0];
    const { container } = render(<MemoryRouter><StickyRouteBar route={route} /></MemoryRouter>);
    const text = container.textContent ?? "";
    const today = formatEur(receiptSeatPrice(route.pricing, "from_hub", 4).todayCents, "always");
    expect(text).toContain(`heute ${today}`);
  });
});
