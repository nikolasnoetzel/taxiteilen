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

const kiel = settlementTerms(15000, 4);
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
    expect(screen.getByText("Frist: Mi, 16.12., 08:56")).toBeInTheDocument();
    const thumb = await screen.findByRole("button", { name: "Beleg groß anzeigen" });
    expect(within(thumb).getByRole("img")).toHaveAttribute("alt", expect.stringMatching(nb("Taxibeleg, hochgeladen am 14.12.2026, Betrag laut Lena: 120,00 €")));
    expect(screen.getByRole("button", { name: "Stimmt etwas nicht?" })).toBeInTheDocument();
    const question = screen.getByRole("group", { name: "Passt der Beleg zu eurer Fahrt?" });
    fireEvent.click(within(question).getByLabelText("Ja"));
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
