import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { submitReceipt, declareNoReceipt, uploadReceipt, prepareReceiptImage } = vi.hoisted(() => ({
  submitReceipt: vi.fn(),
  declareNoReceipt: vi.fn(),
  uploadReceipt: vi.fn(),
  prepareReceiptImage: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() }, storage: { from: vi.fn() } } }));
vi.mock("@/lib/api", async (orig) => {
  const real = await orig<typeof import("@/lib/api")>();
  return { ...real, api: { ...real.api, submitReceipt, declareNoReceipt } };
});
vi.mock("@/lib/receipt-capture", async (orig) => {
  const real = await orig<typeof import("@/lib/receipt-capture")>();
  return {
    ...real,
    prepareReceiptImage,
    uploadReceipt,
    newReceiptPaths: (ride: string) => ({ storagePath: `${ride}/s.jpg`, originalPath: `${ride}/o.heic` }),
  };
});

import { settlementTerms } from "@/lib/settlement";
import { ReceiptPriceBreakdown } from "@/components/settlement/ReceiptPriceBreakdown";
import { ReceiptUpload } from "@/components/settlement/ReceiptUpload";
import { RideCard } from "@/components/RideCard";
import { PolicyNote } from "@/components/PolicyNote";
import type { RideGroupWithSeats } from "@/hooks/use-rides";
import type { RouteWithPlaces } from "@/hooks/use-routes";

// Pinned to the v1 rules (10 % buffer, capped at R_cap): legacy rides keep this math.
const kiel = settlementTerms(15000, 4, 15, 10, { rulesVersion: 1 });
const nb = (s: string) => new RegExp(s.replace(/ €/g, "\\s€").replace(/[().]/g, (c) => `\\${c}`));

describe("ReceiptPriceBreakdown (F.2, N.1)", () => {
  it("today's amount is the largest figure, the expected amount sits directly below", () => {
    render(<ReceiptPriceBreakdown terms={kiel} persons={1} initiatorName="Lena" />);
    const today = screen.getByTestId("today-amount");
    expect(today).toHaveTextContent(nb("47,44 €"));
    expect(today.className).toMatch(/text-3xl/);
    expect(today.className).toMatch(/font-bold/);
    const expected = screen.getByTestId("expected-amount");
    expect(expected).toHaveTextContent(nb("43,13 €"));
    expect(expected.className).not.toMatch(/font-bold|text-3xl/);
    expect(screen.getByText("Heute zahlst du")).toBeInTheDocument();
    expect(screen.getByText("Voraussichtlich zahlst du am Ende")).toBeInTheDocument();
    expect(screen.getByText(nb("inkl. 4,31 € Puffer, der nach der Fahrt zurückkommt"))).toBeInTheDocument();
    expect(screen.getByText(nb("wenn das Taxi den Richtpreis von 150,00 € kostet"))).toBeInTheDocument();
    expect(screen.getByText(/Mehr zahlst du nie\./)).toBeInTheDocument();
    expect(screen.getByText("Taxi kostet 120 €")).toBeInTheDocument();
    expect(screen.getByText(/Die Erstattung veranlassen wir meist 2 bis 3 Tage nach der Fahrt/)).toBeInTheDocument();
    // the buffer explainer is a native disclosure
    expect(screen.getByText("Wie funktioniert der Puffer?").tagName).toBe("SUMMARY");
  });

  it("shows the quote line", () => {
    render(<ReceiptPriceBreakdown terms={kiel} persons={1} initiatorName="Lena" quotedFareCents={14000} />);
    expect(screen.getByText(nb("Zugesagter Preis der Zentrale: 140,00 €. Dann zahlst du voraussichtlich 40,25 €."))).toBeInTheDocument();
  });

  it("two persons double the amounts", () => {
    render(<ReceiptPriceBreakdown terms={kiel} persons={2} initiatorName="Lena" />);
    expect(screen.getByTestId("today-amount")).toHaveTextContent(nb("94,88 €"));
    expect(screen.getByText("So rechnen wir ab (2 Personen):")).toBeInTheDocument();
  });
});

const route = {
  id: "r1",
  hub: { id: "h", name: "Hamburg Airport", city_name: "Hamburg", code: "HAM" },
  city: { id: "c", name: "Kiel" },
  fixed_price_cents: 15000,
  duration_min: 75,
} as unknown as RouteWithPlaces;

const baseRide = {
  id: "g1",
  route_id: "r1",
  direction: "to_hub",
  departure_at: "2026-12-14T06:00:00Z",
  seats_total: 4,
  seats_taken: 1,
  members_count: 1,
  seat_price_cents: 3750,
  richtpreis_cents: 15000,
  seat_cap_cents: 4125,
  fee_pct: 15,
  buffer_pct: 10,
} as unknown as RideGroupWithSeats;

describe("RideCard (F.3)", () => {
  it("fixed rides keep today's price line", () => {
    render(
      <MemoryRouter>
        <RideCard ride={{ ...baseRide, settlement_model: "fixed", richtpreis_cents: null, seat_cap_cents: null }} route={route} />
      </MemoryRouter>,
    );
    expect(screen.getByText("pro Person, alles inklusive")).toBeInTheDocument();
    expect(screen.queryByText("Richtpreis")).not.toBeInTheDocument();
  });

  it("receipt rides show today's amount incl. buffer and the expected amount", () => {
    render(
      <MemoryRouter>
        <RideCard ride={{ ...baseRide, settlement_model: "receipt" }} route={route} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Richtpreis")).toBeInTheDocument();
    expect(screen.getByText("inkl. Puffer")).toBeInTheDocument();
    expect(screen.getByText(nb("voraussichtlich 43,13 €"))).toBeInTheDocument();
    expect(screen.queryByText(/alles inklusive/)).not.toBeInTheDocument();
  });
});

describe("PolicyNote (F.9)", () => {
  it("late text only changes for receipt rides", () => {
    const soon = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const { rerender } = render(<PolicyNote departureAt={soon} />);
    // Live copy (audit): "… bis zur Abfahrt. Bei Stornierung wird der Betrag einbehalten."
    expect(screen.getByText(/Bei Stornierung wird der Betrag einbehalten/)).toBeInTheDocument();
    rerender(<PolicyNote departureAt={soon} receipt />);
    // AGB § 8 Abs. 1: settled like a seat that rode along; without terms the limits are named without numbers
    expect(screen.getByText(/rechnen wir deinen Platz nach dem Taxibeleg ab, als wärst du mitgefahren/)).toBeInTheDocument();
    expect(screen.getByText(/höchstens den Höchstbetrag der Nachzahlung/)).toBeInTheDocument();
    expect(screen.queryByText(/einbehalten/)).not.toBeInTheDocument();
    // with the frozen terms of a v2 ride (Kiel 160 €, 4 seats): Puffergrenze and Höchstbetrag of this booking
    const kiel = settlementTerms(16000, 4);
    rerender(<PolicyNote departureAt={soon} receipt terms={kiel} persons={2} />);
    expect(screen.getByText(nb("Kostet das Taxi mehr als 192,00 €, zahlst du wie alle deinen Teil nach, höchstens 27,60 €."))).toBeInTheDocument();
    expect(screen.getByText(/Wird dein Platz neu gebucht, bekommst du deinen Fahrtanteil zurück; die Servicegebühr bleibt bei uns\./)).toBeInTheDocument();
  });
});

describe("ReceiptUpload (F.4)", () => {
  const ride = "11111111-1111-4111-8111-111111111111";
  beforeEach(() => {
    submitReceipt.mockReset().mockResolvedValue({ receipt_ids: ["x"], settlement_status: "in_review" });
    declareNoReceipt.mockReset().mockResolvedValue({ settlement_status: "escalated" });
    uploadReceipt.mockReset().mockResolvedValue(undefined);
    prepareReceiptImage.mockReset().mockResolvedValue({
      jpeg: new Blob(["x"], { type: "image/jpeg" }),
      width: 1200,
      height: 1600,
      original: new File(["y"], "IMG.HEIC", { type: "image/heic" }),
      originalExt: "heic",
      previewUrl: "blob:preview",
    });
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  function renderUpload(onDone = vi.fn()) {
    const utils = render(
      <ReceiptUpload
        rideId={ride}
        terms={kiel}
        otherPersons={3}
        fareLowCents={13000}
        windowDates={["2026-12-14"]}
        allowNoReceipt
        noReceiptCapCents={13000}
        onDone={onDone}
      />,
    );
    return { ...utils, onDone };
  }

  it("photo, kind, amount with live preview, date, trip, confirm, submit", async () => {
    const { container, onDone } = renderUpload();
    expect(screen.getByRole("button", { name: /Foto machen/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Aus der Galerie/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Digitaler Beleg \(Screenshot\)/ })).toBeInTheDocument();
    const camera = container.querySelector('input[capture="environment"]') as HTMLInputElement;
    expect(camera.accept).toBe("image/*");
    fireEvent.change(camera, { target: { files: [new File(["y"], "IMG.HEIC", { type: "image/heic" })] } });
    await screen.findByRole("img", { name: "Dein Taxibeleg" });
    fireEvent.click(screen.getByRole("button", { name: "Passt" }));

    fireEvent.click(screen.getByLabelText("Ausdruck vom Taxameter"));
    const amount = screen.getByLabelText("Betrag auf dem Beleg (wie gedruckt)") as HTMLInputElement;
    expect(amount).toHaveAttribute("inputmode", "decimal");
    expect(amount.className).toMatch(/text-\[20px\]/);
    fireEvent.change(amount, { target: { value: "120" } });
    const live = screen.getByTestId("upload-preview");
    expect(live.parentElement).toHaveAttribute("aria-live", "polite");
    expect(live).toHaveTextContent(nb("Verteilt werden 120,00 €. Pro Platz 30,00 €. Du bekommst voraussichtlich 90,00 €."));

    fireEvent.click(screen.getByLabelText("14.12."));
    const trip = screen.getByRole("group", { name: "Endete die Fahrt für alle am gemeinsamen Ziel?" });
    fireEvent.click(within(trip).getByLabelText("Ja"));
    const submit = screen.getByRole("button", { name: "Beleg einreichen" });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /Das ist der Originalbeleg dieser Fahrt/ }));
    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    await waitFor(() => expect(submitReceipt).toHaveBeenCalledTimes(1));
    expect(uploadReceipt).toHaveBeenCalledWith(expect.objectContaining({ originalExt: "heic" }), {
      storagePath: `${ride}/s.jpg`,
      originalPath: `${ride}/o.heic`,
    });
    expect(submitReceipt.mock.calls[0][0]).toMatchObject({
      ride_group_id: ride,
      trip_shape: "single_cab",
      common_destination: true,
      private_extra_cents: 0,
      confirm_original: true,
      capture: { source: "camera" },
      receipts: [
        { cab_index: 1, storage_path: `${ride}/s.jpg`, original_path: `${ride}/o.heic`, kind: "meter_print", total_cents: 12000, tip_cents: 0, receipt_date: "2026-12-14", taxi_number: null },
      ],
    });
    expect(await screen.findByText("Heb den Beleg auf, bis die Abrechnung durch ist (etwa 3 Tage).")).toBeInTheDocument();
    expect(onDone).toHaveBeenCalled();
  });

  it("keeps the photo and offers 'Erneut senden' after a failure", async () => {
    submitReceipt.mockRejectedValueOnce(new Error("Keine Verbindung."));
    const { container } = renderUpload();
    fireEvent.change(container.querySelector('input[capture="environment"]')!, { target: { files: [new File(["y"], "a.jpg", { type: "image/jpeg" })] } });
    fireEvent.click(await screen.findByRole("button", { name: "Passt" }));
    fireEvent.click(screen.getByLabelText("Ausdruck vom Taxameter"));
    fireEvent.change(screen.getByLabelText("Betrag auf dem Beleg (wie gedruckt)"), { target: { value: "150,00" } });
    fireEvent.change(screen.getByLabelText("davon Trinkgeld (optional)"), { target: { value: "5" } });
    fireEvent.click(screen.getByLabelText("14.12."));
    fireEvent.click(within(screen.getByRole("group", { name: /gemeinsamen Ziel/ })).getByLabelText("Ja"));
    fireEvent.click(screen.getByRole("checkbox", { name: /Originalbeleg/ }));
    fireEvent.click(screen.getByRole("button", { name: "Beleg einreichen" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Keine Verbindung.");
    fireEvent.click(screen.getByRole("button", { name: "Erneut senden" }));
    await waitFor(() => expect(submitReceipt).toHaveBeenCalledTimes(2));
    // same paths both times: the server sees a repeat, not a second receipt
    expect(submitReceipt.mock.calls[1][0].receipts[0]).toMatchObject({ storage_path: `${ride}/s.jpg`, total_cents: 15000, tip_cents: 500 });
    expect(prepareReceiptImage).toHaveBeenCalledTimes(1);
  });

  it("'Ich habe keinen Beleg' declares the reason and amount", async () => {
    renderUpload();
    fireEvent.click(screen.getByRole("button", { name: "Ich habe keinen Beleg" }));
    expect(screen.getByText(nb("Ohne Beleg rechnen wir höchstens mit 130,00 € ab, und nur wenn ein Mitfahrer die Fahrt bestätigt."), { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Fahrer hatte keinen Beleg"));
    fireEvent.change(screen.getByLabelText("Was hat die Fahrt gekostet?"), { target: { value: "140" } });
    fireEvent.click(screen.getByRole("button", { name: "Absenden" }));
    await waitFor(() =>
      expect(declareNoReceipt).toHaveBeenCalledWith({ ride_group_id: ride, reason: "driver_no_receipt", total_cents: 14000 }),
    );
  });
});
