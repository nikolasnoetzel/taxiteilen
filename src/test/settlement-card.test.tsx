import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { attestRide, getReceiptImage, setQuote } = vi.hoisted(() => ({
  attestRide: vi.fn(),
  getReceiptImage: vi.fn(),
  setQuote: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() }, storage: { from: vi.fn() } } }));
vi.mock("@/lib/api", async (orig) => {
  const real = await orig<typeof import("@/lib/api")>();
  return { ...real, api: { ...real.api, attestRide, getReceiptImage, setQuote } };
});

import { settlementTerms } from "@/lib/settlement";
import { SettlementCard, type SettlementCardProps } from "@/components/settlement/SettlementCard";
import { frozenFareLowCents } from "@/lib/settlement-view";

// Pinned to the v1 rules (10 % buffer, capped at R_cap): legacy rides keep this math.
const kiel = settlementTerms(15000, 4, 15, 10, { rulesVersion: 1 });
const nb = (s: string) => new RegExp(s.replace(/ €/g, "\\s€").replace(/[().+]/g, (c) => `\\${c}`));

function renderCard(over: Partial<SettlementCardProps>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props: SettlementCardProps = {
    rideId: "g1",
    view: { model: "receipt", status: "pending_ride" },
    extra: null,
    terms: kiel,
    initiatorName: "Lena",
    departureAt: new Date(Date.now() + 48 * 3_600_000).toISOString(),
    durationMin: 75,
    otherPersons: 3,
    fareLowCents: 13000,
    onChanged: vi.fn(),
    ...over,
  };
  return render(
    <QueryClientProvider client={client}>
      <SettlementCard {...props} />
    </QueryClientProvider>,
  );
}

describe("SettlementCard", () => {
  beforeEach(() => {
    attestRide.mockReset().mockResolvedValue({ recorded: true, settlement_status: "in_review", witness: true });
    getReceiptImage.mockReset().mockResolvedValue({ images: [{ receipt_id: "r1", cab_index: 1, url: "https://x/r1.jpg", deleted: false }], expires_in: 900 });
    setQuote.mockReset().mockResolvedValue({ quoted_fare_cents: 14000, quoted_at: "", change_left: true });
  });

  it("initiator before the ride: expected payout and the quote field (F.6)", async () => {
    renderCard({
      view: { model: "receipt", status: "pending_ride", is_initiator: true, receipts: [], initiator: { expected_payout_cents: null, expected_label: "voraussichtlich", objections_open: 0, can_upload: false, next_action: null } },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      nb("Nach der Fahrt lädst du hier den Beleg hoch. Voraussichtliche Auszahlung bei 150,00 €: 112,50 €."),
    );
    fireEvent.change(screen.getByLabelText("Zugesagter Preis der Zentrale (optional)"), { target: { value: "140" } });
    fireEvent.click(screen.getByRole("button", { name: "Preis speichern" }));
    await waitFor(() => expect(setQuote).toHaveBeenCalledWith("g1", 14000));
  });

  it("rider with the receipt in review: image button, amounts, 'Passt der Beleg?' (F.5)", async () => {
    renderCard({
      view: {
        model: "receipt",
        status: "in_review",
        is_initiator: false,
        amount_final: true,
        shared_amount_cents: 12000,
        objection_deadline: "2026-12-16T07:56:00Z",
        receipts: [{ id: "r1", cab_index: 1, image_available: true, uploaded_at: "2026-12-14T09:00:00Z" }],
        my: {
          amount_cents: 4744,
          buffer_cents: 431,
          expected_share_cents: 3000,
          expected_fee_cents: 450,
          expected_refund_cents: 1294,
          refund_status: "none",
          refunded_cents: null,
          witness: true,
          attestation: null,
          can_object: true,
          objection: null,
        },
      },
      extra: { hold_backstop_at: null, resubmit_due_at: null, resubmit_reason: null, no_receipt_declared: false, settled_at: null, receipt_total_cents: 12500, open_objections: [] },
    });
    expect(screen.getByText(nb("Taxipreis laut Beleg: 125,00 €, verteilt: 120,00 €"))).toBeInTheDocument();
    expect(screen.getByText(nb("Dein Anteil: 30,00 € + 4,50 € Gebühr"))).toBeInTheDocument();
    expect(screen.getByText(nb("Du bekommst voraussichtlich 12,94 € zurück"))).toBeInTheDocument();
    expect(screen.getByText("Frist: Mi, 16.12., 08:56 Uhr")).toBeInTheDocument();
    const thumb = await screen.findByRole("button", { name: "Beleg groß anzeigen" });
    expect(within(thumb).getByRole("img")).toHaveAttribute("alt", expect.stringMatching(nb("Taxibeleg, hochgeladen am 14.12.2026, Betrag laut Lena: 120,00 €")));
    expect(screen.getByRole("button", { name: "Stimmt etwas nicht?" })).toBeInTheDocument();
    const question = screen.getByRole("group", { name: "Passt der Beleg zu eurer Fahrt?" });
    fireEvent.click(within(question).getByLabelText("Ja"));
    // review fix (WCAG 3.2.2): selecting only selects, the button sends
    expect(attestRide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Antwort senden" }));
    await waitFor(() => expect(attestRide).toHaveBeenCalledWith({ ride_group_id: "g1", receipt_answer: "confirm" }));
  });

  it("rider without a seat in the cab never gets the image (no-show)", () => {
    renderCard({
      view: {
        model: "receipt",
        status: "in_review",
        is_initiator: false,
        amount_final: false,
        receipts: [{ id: "r1", cab_index: 1, image_available: false, uploaded_at: "2026-12-14T09:00:00Z" }],
        my: {
          amount_cents: 4744, buffer_cents: 431, expected_share_cents: null, expected_fee_cents: null, expected_refund_cents: null,
          refund_status: null, refunded_cents: null, witness: false, attestation: null, can_object: false, objection: null,
        },
      },
    });
    expect(screen.queryByRole("button", { name: "Beleg groß anzeigen" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Passt der Beleg zu eurer Fahrt?" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Der Beleg ist da, den Betrag prüfen wir noch.");
    expect(getReceiptImage).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Review fixes (settlement: review fixes)
// ---------------------------------------------------------------------------
const riderMine = (over: Record<string, unknown> = {}) => ({
  amount_cents: 4744, buffer_cents: 431, expected_share_cents: null, expected_fee_cents: null, expected_refund_cents: null,
  refund_status: null, refunded_cents: null, witness: true, attestation: null, can_object: false, objection: null, ...over,
});
const noExtra = { hold_backstop_at: null, resubmit_due_at: null, resubmit_reason: null, no_receipt_declared: false, settled_at: null, receipt_total_cents: null, open_objections: [] };

describe("SettlementCard review fixes", () => {
  beforeEach(() => {
    attestRide.mockReset().mockResolvedValue({ recorded: true, settlement_status: "escalated", witness: true });
    getReceiptImage.mockReset();
  });

  it("U1: after 'kein Beleg' (escalated, no receipt) riders are asked whether the ride happened", async () => {
    renderCard({
      view: { model: "receipt", status: "escalated", is_initiator: false, receipts: [], my: riderMine() as never },
      extra: { ...noExtra, no_receipt_declared: true, hold_backstop_at: "2026-12-21T06:00:00Z" },
    });
    expect(screen.getByRole("status")).toHaveTextContent("Der Beleg fehlt noch.");
    expect(screen.queryByText("Der Beleg ist da, den Betrag prüfen wir noch.")).not.toBeInTheDocument();
    const question = screen.getByRole("group", { name: "Hat die Fahrt mit dir stattgefunden?" });
    fireEvent.click(within(question).getByLabelText("Ja"));
    fireEvent.click(screen.getByRole("button", { name: "Antwort senden" }));
    await waitFor(() => expect(attestRide).toHaveBeenCalledWith({ ride_group_id: "g1", ride_happened: "yes" }));
  });

  it("U1: the mail link preselects the answer but still needs an explicit send", async () => {
    renderCard({
      view: { model: "receipt", status: "no_receipt_hold", is_initiator: false, receipts: [], my: riderMine() as never },
      extra: noExtra,
      presetRideAnswer: "yes",
    });
    expect(screen.getByLabelText("Ja")).toBeChecked();
    expect(attestRide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Antwort senden" }));
    await waitFor(() => expect(attestRide).toHaveBeenCalledWith({ ride_group_id: "g1", ride_happened: "yes" }));
  });

  it("U2: arrow keys move the selection without sending, 'Nein' needs a confirmation", async () => {
    renderCard({
      view: { model: "receipt", status: "no_receipt_hold", is_initiator: false, receipts: [], my: riderMine() as never },
      extra: noExtra,
    });
    const question = screen.getByRole("group", { name: "Hat die Fahrt mit dir stattgefunden?" });
    const yes = within(question).getByLabelText("Ja");
    yes.focus();
    fireEvent.keyDown(yes, { key: "ArrowRight" });
    fireEvent.click(within(question).getByLabelText("Nein")); // what the browser does on ArrowRight
    expect(attestRide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Antwort senden" }));
    expect(attestRide).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Du antwortest „Nein“");
    fireEvent.click(screen.getByRole("button", { name: "Ja, so senden" }));
    await waitFor(() => expect(attestRide).toHaveBeenCalledWith({ ride_group_id: "g1", ride_happened: "no" }));
  });

  it("U3: a failed settlement refund is never shown as 'zurück auf deiner Karte'", () => {
    renderCard({
      view: { model: "receipt", status: "settled", is_initiator: false, receipts: [], my: riderMine({ expected_refund_cents: 1610, refund_status: "failed", witness: false }) as never },
      extra: noExtra,
    });
    expect(screen.getByRole("status")).toHaveTextContent(nb("Deine Erstattung über 16,10 € verzögert sich"));
    expect(screen.queryByText(/zurück auf deiner Karte/)).not.toBeInTheDocument();
  });

  it("U4: a capped approval shows the distributed amount and the cap sentence", () => {
    renderCard({
      view: {
        model: "receipt", status: "approved", is_initiator: false, amount_final: true, shared_amount_cents: 19000,
        receipts: [{ id: "r1", cab_index: 1, image_available: false, uploaded_at: "2026-12-14T09:00:00Z" }],
        my: riderMine({ witness: false, expected_share_cents: 4125, expected_fee_cents: 619, expected_refund_cents: 0 }) as never,
      },
      extra: { ...noExtra, receipt_total_cents: 19000, counted_amount_cents: 16500 },
    });
    expect(screen.getByText(nb("Taxipreis laut Beleg: 190,00 €, verteilt: 165,00 €"))).toBeInTheDocument();
    expect(screen.getByText(nb("Verteilt werden höchstens 165,00 € (Richtpreis plus 10 %). Den Rest trägt Lena."))).toBeInTheDocument();
  });

  it("U4/U12: initiator sees the capped approval and the payout net of receivables", () => {
    const init = { expected_payout_cents: 12375, expected_label: "voraussichtlich" as const, objections_open: 0, can_upload: false, next_action: null };
    const { unmount } = renderCard({
      view: { model: "receipt", status: "approved", is_initiator: true, amount_final: true, shared_amount_cents: 19000, receipts: [], initiator: init },
      extra: { ...noExtra, counted_amount_cents: 16500 },
    });
    expect(screen.getByRole("status")).toHaveTextContent(nb("Freigegeben: 165,00 € (Beleg 190,00 €, über der Puffergrenze trägst du den Rest)."));
    unmount();
    renderCard({
      view: { model: "receipt", status: "settled", is_initiator: true, receipts: [], initiator: { ...init, expected_payout_cents: 3750, expected_label: "ausgezahlt", netted_cents: 500 } },
      extra: noExtra,
    });
    expect(screen.getByText(nb("Ausgezahlt: 32,50 € (5,00 € mit einer offenen Forderung verrechnet)"))).toBeInTheDocument();
  });

  it("U15: after 'kein Beleg' the initiator gets 'Beleg doch hochladen', not 'Beleg ersetzen'", () => {
    renderCard({
      view: {
        model: "receipt", status: "escalated", is_initiator: true, receipts: [],
        initiator: { expected_payout_cents: null, expected_label: "voraussichtlich", objections_open: 0, can_upload: true, next_action: "upload_receipt" },
      },
      extra: { ...noExtra, no_receipt_declared: true, hold_backstop_at: "2026-12-21T06:00:00Z" },
      departureAt: new Date(Date.now() - 48 * 3_600_000).toISOString(),
    });
    expect(screen.queryByRole("button", { name: "Beleg ersetzen" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Beleg doch hochladen" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Dein Beleg fehlt.");
  });

  it("large ride: the no-receipt cap uses the fare frozen on the settlement (with the surcharge), as declare-no-receipt does", () => {
    renderCard({
      view: {
        model: "receipt", status: "escalated", is_initiator: true, receipts: [], richtpreis_cents: 15000,
        initiator: { expected_payout_cents: null, expected_label: "voraussichtlich", objections_open: 0, can_upload: true, next_action: "upload_receipt" },
      },
      // route value 96,00 €, frozen on the settlement 106,00 € (plus 10,00 € large-vehicle surcharge)
      fareLowCents: 9600,
      extra: { ...noExtra, no_receipt_declared: true, hold_backstop_at: "2026-12-21T06:00:00Z", fare_low_cents: 10600 },
      departureAt: new Date(Date.now() - 48 * 3_600_000).toISOString(),
    });
    expect(screen.getByRole("status")).toHaveTextContent(nb("ohne Beleg mit höchstens 106,00 € ab"));
    expect(screen.getByRole("status")).not.toHaveTextContent(nb("höchstens 96,00 €"));
  });
});

describe("frozenFareLowCents", () => {
  const route = { fare_low_to_hub_cents: 9600, fare_low_from_hub_cents: 9000, large_vehicle_surcharge_cents: 1000 };
  it("prefers the settlement's frozen value, else the route value plus the large-vehicle surcharge", () => {
    expect(frozenFareLowCents({ fare_low_cents: 10600 }, route, { direction: "to_hub", vehicle_class: "large" })).toBe(10600);
    expect(frozenFareLowCents({ fare_low_cents: 9600 }, route, { direction: "to_hub", vehicle_class: "large" })).toBe(9600);
    expect(frozenFareLowCents(null, route, { direction: "to_hub", vehicle_class: "large" })).toBe(10600);
    expect(frozenFareLowCents(undefined, route, { direction: "from_hub", vehicle_class: "standard" })).toBe(9000);
    expect(frozenFareLowCents(null, { ...route, fare_low_to_hub_cents: null }, { direction: "to_hub", vehicle_class: "large" })).toBeNull();
  });
});
