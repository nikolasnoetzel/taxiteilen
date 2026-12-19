// Democratic settlement (rules version 2) in the app: price block with range
// and the above-cap row, consent, rider and initiator top-up texts, the
// initiator's upload preview and the ride-creation summary. Kiel: Richtpreis
// 160 EUR, 4 seats, buffer 20 %, mu 150 %.
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() }, rpc: vi.fn() } }));

import { settlementTerms } from "@/lib/settlement";
import { ReceiptPriceBreakdown } from "@/components/settlement/ReceiptPriceBreakdown";
import {
  actionLabel,
  amountWarnings,
  createRideSummary,
  exampleRows,
  initiatorStatusText,
  initiatorTopupText,
  maxPriceText,
  payoutSplitAt,
  rangeText,
  receiptFareRange,
  receiptTermsOf,
  riderTopupState,
  topupConsentText,
  topupLimitLabel,
  topupPath,
  uploadPreview,
  uploadPreviewText,
} from "@/lib/settlement-view";
import type { InitiatorTopupSummary, MyTopupSummary, RideGroupRow } from "@/integrations/supabase/types";

const plain = (s: string | null | undefined) => (s ?? "").replace(/\u00a0/g, " ");
const nb = (s: string) => new RegExp(s.replace(/ €/g, "\\s€").replace(/[().]/g, (c) => `\\${c}`));
const kiel = settlementTerms(16000, 4);
const KIEL_RANGE = { lowCents: 14900, highCents: 17000 };

describe("terms of a ride", () => {
  const base = {
    settlement_model: "receipt",
    richtpreis_cents: 16000,
    seat_price_cents: 4000,
    seat_cap_cents: 4800,
    fee_pct: 15,
    buffer_pct: 20,
    seats_total: 4,
  } as unknown as RideGroupRow;

  it("a ride without a rules version keeps the old rules (column default 1)", () => {
    const t = receiptTermsOf(base)!;
    expect(t.rulesVersion).toBe(1);
    expect(t.rMaxCents).toBeNull();
    expect(maxPriceText(t)).toBeNull();
    expect(topupConsentText(t)).toBeNull();
  });

  it("a v2 ride carries R_max from its frozen top-up limit", () => {
    const t = receiptTermsOf({ ...base, settlement_rules_version: 2, topup_max_pct: 150, topup_min_cents: 50 })!;
    expect(t.rulesVersion).toBe(2);
    expect(t.rMaxCents).toBe(24000);
    expect(t.seatCapCents).toBe(4800);
  });

  it("derives a range when the ride has none frozen", () => {
    expect(receiptFareRange(kiel, null)).toEqual({ lowCents: 14400, highCents: 19200 });
    expect(receiptFareRange(kiel, KIEL_RANGE)).toEqual(KIEL_RANGE);
  });
});

describe("price texts (D2.D7, amendment 21)", () => {
  it("range line without 'meist'", () => {
    const t = plain(rangeText(kiel, KIEL_RANGE, 1));
    expect(t).toBe(
      "Laut unserer Recherche kostet das Taxi auf dieser Strecke etwa 149 € bis 170 €, für dich also etwa 42,84 € bis 48,88 €.",
    );
    expect(t).not.toMatch(/meist/);
  });

  it("closing line: the Höchstgrenze and the maximum (every receipt is checked, AGB § 6 Abs. 4)", () => {
    expect(plain(maxPriceText(kiel, 1))).toBe(
      "Kostet das Taxi mehr als 192 €, teilen alle den Mehrbetrag zu gleichen Teilen, bis zur Höchstgrenze von 240 €. Höchstens zahlst du 69,00 €.",
    );
    expect(plain(maxPriceText(kiel, 1))).not.toMatch(/von Hand/);
  });

  it("example rows at 120, 160, 192 and 210 EUR", () => {
    const rows = exampleRows(kiel, 1).map((r) => [r.label, plain(r.text)]);
    expect(rows).toEqual([
      ["Taxi kostet 120 €", "du zahlst 34,50 €, 20,70 € kommen zurück"],
      ["Taxi kostet 160 €", "du zahlst 46,00 €, 9,20 € kommen zurück"],
      ["Taxi kostet 192 €", "du zahlst 55,20 €, nichts kommt zurück"],
      ["Taxi kostet 210 €", "du zahlst 60,38 €, wir buchen 5,18 € nach"],
    ]);
    expect(rows.join(" ")).not.toMatch(/Mehr zahlst du nie/);
  });

  it("consent names the most that can be charged later", () => {
    const t = plain(topupConsentText(kiel, 1));
    expect(t).toMatch(/speichern wir deine Zahlungsart bei Stripe für diese Fahrt/);
    expect(t).toMatch(/mehr als 192 €/);
    expect(t).toMatch(/höchstens 13,80 €/);
    expect(t).toMatch(/Vorher zeigen wir dir den Beleg/);
    expect(plain(topupConsentText(kiel, 2))).toMatch(/höchstens 27,60 €/);
  });

  it("names the limit as a multiple of the Richtpreis", () => {
    expect(topupLimitLabel(150)).toBe("das 1,5-fache des Richtpreises");
  });
});

describe("ReceiptPriceBreakdown on a v2 ride", () => {
  it("today largest, then expected, range, four rows, maximum and consent", () => {
    render(<ReceiptPriceBreakdown terms={kiel} persons={1} initiatorName="Lena" fareRange={KIEL_RANGE} />);
    const today = screen.getByTestId("today-amount");
    expect(today).toHaveTextContent(nb("55,20 €"));
    expect(today.className).toMatch(/text-3xl/);
    expect(screen.getByTestId("expected-amount")).toHaveTextContent(nb("46,00 €"));
    expect(screen.getByText(nb("inkl. 9,20 € Puffer, der nach der Fahrt zurückkommt"))).toBeInTheDocument();
    expect(screen.getByTestId("price-range")).toHaveTextContent(nb("etwa 42,84 € bis 48,88 €"));
    expect(screen.getByText("Taxi kostet 210 €")).toBeInTheDocument();
    expect(screen.getByText(nb("du zahlst 60,38 €, wir buchen 5,18 € nach"))).toBeInTheDocument();
    expect(screen.getByTestId("max-amount")).toHaveTextContent(nb("Höchstens zahlst du 69,00 €."));
    expect(screen.getByTestId("topup-consent")).toHaveTextContent(nb("höchstens 13,80 €"));
    expect(screen.getByText(/Wird das Taxi teurer, teilen sich alle den Mehrbetrag, auch der Initiator\./)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Mehr zahlst du nie/);
    // PAngV order: today before expected before the range
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Heute zahlst du")).toBeLessThan(text.indexOf("Voraussichtlich zahlst du"));
    expect(text.indexOf("Voraussichtlich zahlst du")).toBeLessThan(text.indexOf("Laut unserer Recherche"));
  });
});

describe("rider top-up states (D2.D7)", () => {
  const t = (over: Partial<MyTopupSummary>): MyTopupSummary => ({
    id: "t1",
    amount_cents: 518,
    share_cents: 450,
    fee_cents: 68,
    status: "scheduled",
    due_at: null,
    paid_via: null,
    payable: false,
    ...over,
  });

  it("announced before the freeze", () => {
    const s = riderTopupState({ topup: null, expectedTopupCents: 518, chargeFromAt: "2026-12-22T10:00:00Z" })!;
    expect(s.title).toBe("Nachbelastung angekündigt");
    expect(plain(s.text)).toMatch(/Wir buchen 5,18 € von deiner hinterlegten Zahlungsart nach, frühestens am/);
    expect(plain(s.text)).toMatch(/auch der Initiator/);
    expect(plain(s.text)).toMatch(/Stimmt etwas nicht\? Dann melde dich vorher\./);
    expect(riderTopupState({ topup: null, expectedTopupCents: 0 })).toBeNull();
  });

  it("charged, failed with link, defaulted, waived", () => {
    expect(riderTopupState({ topup: t({ status: "succeeded", paid_via: "off_session" }) })!.title).toBe("Nachgebucht");
    const failed = riderTopupState({ topup: t({ status: "action_required", due_at: "2026-12-30T10:00:00Z", payable: true }) })!;
    expect(failed.title).toBe("Bitte nachzahlen");
    expect(failed.payable).toBe(true);
    expect(plain(failed.text)).toMatch(/Bitte zahl 5,18 € bis/);
    const open = riderTopupState({ topup: t({ status: "defaulted", payable: true }) })!;
    expect(open.title).toBe("Nachzahlung offen");
    expect(open.text).toMatch(/keine Fahrten buchen oder anlegen/);
    expect(riderTopupState({ topup: t({ status: "waived" }) })!.title).toBe("Keine Nachzahlung");
    expect(riderTopupState({ topup: t({ status: "canceled" }) })).toBeNull();
    expect(topupPath("t1")).toBe("/nachzahlung/t1");
    expect(actionLabel("topup_payment")).toBe("Nachzahlung bezahlen");
  });
});

describe("initiator texts never promise money not collected (amendment 21)", () => {
  it("upload preview at 210 EUR with three riders: 144,00 now and 4,50 each later", () => {
    const p = uploadPreview({ terms: kiel, totalCents: 21000, tipCents: 0, privateExtraCents: 0, otherPersons: 3 })!;
    expect(plain(uploadPreviewText(p))).toBe(
      "Verteilt werden 210,00 €. Pro Platz 52,50 €, auch für deinen. " +
        "Du bekommst jetzt voraussichtlich 144,00 € und pro Platz 4,50 € mehr, sobald die Nachzahlungen da sind. " +
        "Deine Mitfahrer zahlen pro Platz 5,18 € nach. Wir prüfen den Beleg vorher von Hand.",
    );
    expect(payoutSplitAt(kiel, 3, 21000)).toEqual({ nowCents: 14400, perSeatLaterCents: 450, laterCents: 1350 });
  });

  it("upload preview below the cap: refund per rider", () => {
    const p = uploadPreview({ terms: kiel, totalCents: 12000, tipCents: 0, privateExtraCents: 0, otherPersons: 3 })!;
    expect(plain(uploadPreviewText(p))).toBe(
      "Verteilt werden 120,00 €. Pro Platz 30,00 €, auch für deinen. Du bekommst voraussichtlich 90,00 €. Deine Mitfahrer bekommen pro Platz 20,70 € zurück.",
    );
  });

  it("status text in review above the cap", () => {
    const text = plain(
      initiatorStatusText({
        status: "in_review",
        richtpreisCents: 16000,
        expectedAtRichtpreisCents: 12000,
        receiptTotalCents: 21000,
        sharedCents: 21000,
        countedCents: 21000,
        expectedPayoutCents: 15750,
        rMaxCents: 24000,
        payoutSplit: payoutSplitAt(kiel, 3, 21000),
      }),
    );
    expect(text).toMatch(/Du bekommst jetzt voraussichtlich 144,00 € und pro Platz 4,50 € mehr, sobald die Nachzahlungen da sind\./);
    expect(text).not.toMatch(/157,50/);
    expect(text).not.toMatch(/trägst du den Rest/);
  });

  it("aggregates without names; the advance only with the config flag, as 'bis zu'", () => {
    const s: InitiatorTopupSummary = {
      count: 3,
      total_cents: 1350,
      collected_cents: 900,
      open_count: 1,
      open_until: "2026-12-30T10:00:00Z",
      transferred_cents: 900,
      advanced_cents: 0,
      owed_cents: 450,
    };
    const without = plain(initiatorTopupText(s));
    expect(without).toMatch(/2 von 3 Mitfahrern haben nachgezahlt\./);
    expect(without).toMatch(/4,50 € bekommst du, sobald die Nachzahlungen da sind/);
    expect(without).not.toMatch(/vor\./);
    const withAdvance = plain(initiatorTopupText(s, { advanceEnabled: true }));
    expect(withAdvance).toMatch(/bis zu unserer Servicegebühr für diese Fahrt vor\./);
    expect(initiatorTopupText(null)).toBeNull();
  });

  it("amount warning above the cap and above the limit", () => {
    expect(plain(amountWarnings({ sharedCents: 21000, rCapCents: 19200, fareLowCents: null, rMaxCents: 24000 })[0])).toMatch(
      /Den Mehrbetrag teilen alle zu gleichen Teilen, auch du\./,
    );
    const above = plain(amountWarnings({ sharedCents: 25000, rCapCents: 19200, fareLowCents: null, rMaxCents: 24000 })[0]);
    // AGB § 5 Abs. 8 f: above the Höchstgrenze the initiator bears the rest, nothing "not automatically"
    expect(above).toMatch(/Mehr als die Höchstgrenze von 240,00 € verteilen wir nicht, den Teil darüber trägst du\./);
    expect(above).not.toMatch(/automatisch|Einzelfall/);
  });

  it("ride creation summary", () => {
    const text = plain(
      createRideSummary({ from: "Kiel", to: "Hamburg", richtpreisCents: 16000, seatShareCents: 4000, rCapCents: 19200, rMaxCents: 24000 }),
    );
    expect(text).toMatch(/Kostet das Taxi mehr als 192,00 €, zahlen alle den Mehrbetrag zu gleichen Teilen, bis zur Höchstgrenze von 240,00 €\./);
    // P11 (AGB § 5 Abs. 11): the initiator bears more than his own seat
    expect(text).not.toMatch(/Du trägst nur deinen Platz/);
    expect(text).toMatch(
      /Du trägst den Anteil deiner eigenen und der frei gebliebenen Plätze, das Trinkgeld, Kosten nur für dich und was über 240,00 € liegt\./,
    );
    // Q6 (AGB § 4 Abs. 3)
    expect(text).toMatch(/Tipp: Bietet die Taxizentrale für deine Strecke einen Festpreis an, lass ihn dir bei der Bestellung nennen und trag ihn ein\./);
    expect(text).not.toMatch(/trägst du den Rest/);
  });
});

describe("no dashes and du-form in the new texts", () => {
  it("contain no dash used as a dash", () => {
    const texts = [
      rangeText(kiel, KIEL_RANGE),
      maxPriceText(kiel),
      topupConsentText(kiel),
      initiatorTopupText(
        { count: 1, total_cents: 450, collected_cents: 0, open_count: 1, open_until: null, transferred_cents: 0, advanced_cents: 0, owed_cents: 450 },
        { advanceEnabled: true },
      ),
      riderTopupState({ topup: null, expectedTopupCents: 518 })!.text,
    ].join(" ");
    expect(texts).not.toMatch(/—| – /);
    expect(texts).not.toMatch(/\bSie\b/);
  });
});


describe("SettlementCard with a top-up", () => {
  it("rider: 'Bitte nachzahlen' with a link to the pay page; initiator: sums without names", async () => {
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { MemoryRouter } = await import("react-router-dom");
    const { SettlementCard } = await import("@/components/settlement/SettlementCard");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const common = {
      rideId: "g1",
      extra: null,
      terms: kiel,
      initiatorName: "Lena",
      departureAt: new Date(Date.now() - 48 * 3_600_000).toISOString(),
      durationMin: 75,
      otherPersons: 3,
      fareLowCents: 14900,
      onChanged: vi.fn(),
    };
    const { unmount } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SettlementCard
            {...common}
            view={{
              model: "receipt",
              status: "settled",
              is_initiator: false,
              rules_version: 2,
              r_max_cents: 24000,
              receipts: [],
              my: {
                amount_cents: 5520,
                buffer_cents: 920,
                witness: false,
                can_object: false,
                expected_topup_cents: 518,
                topup: { id: "t1", amount_cents: 518, share_cents: 450, fee_cents: 68, status: "action_required", due_at: "2026-12-30T10:00:00Z", paid_via: null, payable: true },
              } as never,
            }}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText("Bitte nachzahlen")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: nb("5,18 € bezahlen") });
    expect(link).toHaveAttribute("href", "/nachzahlung/t1");
    unmount();

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SettlementCard
            {...common}
            topupAdvanceEnabled
            view={{
              model: "receipt",
              status: "executing",
              is_initiator: true,
              rules_version: 2,
              r_max_cents: 24000,
              amount_final: true,
              shared_amount_cents: 21000,
              receipts: [],
              initiator: {
                expected_payout_cents: 15750,
                expected_label: "voraussichtlich",
                objections_open: 0,
                can_upload: false,
                next_action: null,
                topups: { count: 3, total_cents: 1350, collected_cents: 900, open_count: 1, open_until: null, transferred_cents: 900, advanced_cents: 0, owed_cents: 450 },
              } as never,
            }}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/2 von 3 Mitfahrern haben nachgezahlt/)).toBeInTheDocument();
    expect(screen.getByText(/bis zu unserer Servicegebühr/)).toBeInTheDocument();
  });

  it("review fix: settled with top-ups, the transfer line says it covers the bookings only", async () => {
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { MemoryRouter } = await import("react-router-dom");
    const { SettlementCard } = await import("@/components/settlement/SettlementCard");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const card = (topups: unknown) => (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SettlementCard
            rideId="g1"
            extra={{ open_objections: [], payout_transferred_cents: 14400, payout_available_on: "2026-12-25" } as never}
            terms={kiel}
            initiatorName="Lena"
            departureAt={new Date(Date.now() - 96 * 3_600_000).toISOString()}
            durationMin={75}
            otherPersons={3}
            fareLowCents={14900}
            onChanged={vi.fn()}
            view={{
              model: "receipt",
              status: "settled",
              is_initiator: true,
              rules_version: 2,
              r_max_cents: 24000,
              amount_final: true,
              shared_amount_cents: 21000,
              receipts: [],
              initiator: {
                expected_payout_cents: 15750,
                expected_label: "endgültig",
                objections_open: 0,
                can_upload: false,
                next_action: null,
                topups,
              } as never,
            }}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { unmount } = render(card({ count: 3, total_cents: 1350, collected_cents: 1350, open_count: 0, open_until: null, transferred_cents: 1350, advanced_cents: 0, owed_cents: 0 }));
    expect(screen.getByText(nb("Ausgezahlt: 157,50 €"))).toBeInTheDocument();
    expect(screen.getByText(/144,00\s€ aus den Buchungen deiner Mitfahrer sind an dein Auszahlungskonto/)).toBeInTheDocument();
    expect(screen.getByText(/Den Anteil aus den Nachzahlungen überweisen wir getrennt/)).toBeInTheDocument();
    unmount();
    // no top-ups: the plain line
    render(card(null));
    expect(screen.getByText(/144,00\s€ sind an dein Auszahlungskonto/)).toBeInTheDocument();
    expect(screen.queryByText(/aus den Buchungen deiner Mitfahrer/)).toBeNull();
  });
});
