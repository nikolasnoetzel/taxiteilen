import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SeatConfirmation } from "@/components/SeatConfirmation";

describe("SeatConfirmation", () => {
  it("confirming: payment received, seat being confirmed", () => {
    render(<SeatConfirmation phase="confirming" freeCancel />);
    expect(screen.getByText("Zahlung eingegangen")).toBeInTheDocument();
    expect(screen.getByText(/Wir bestätigen deinen Platz/)).toBeInTheDocument();
    expect(screen.queryByText(/Du bist dabei/)).not.toBeInTheDocument();
  });

  it("confirmed ≥ 24 h before departure: e-mail and free cancellation", () => {
    render(<SeatConfirmation phase="confirmed" freeCancel />);
    expect(screen.getByText("Du bist dabei")).toBeInTheDocument();
    expect(screen.getByText(/per E-Mail unterwegs\. Kostenlos stornieren kannst du bis 24 Stunden vor Abfahrt\./)).toBeInTheDocument();
  });

  it("confirmed < 24 h before departure: never promises a free cancellation", () => {
    render(<SeatConfirmation phase="confirmed" freeCancel={false} />);
    expect(screen.getByText("Du bist dabei")).toBeInTheDocument();
    expect(screen.queryByText(/kostenlos/i)).not.toBeInTheDocument();
  });

  it("slow: says the confirmation comes by e-mail", () => {
    render(<SeatConfirmation phase="slow" freeCancel />);
    expect(screen.getByText(/dauert etwas länger — du bekommst eine E-Mail/)).toBeInTheDocument();
  });

  it("bar variant keeps the copy short", () => {
    render(<SeatConfirmation phase="confirmed" freeCancel variant="bar" />);
    expect(screen.getByText("Die Bestätigung kommt per E-Mail.")).toBeInTheDocument();
  });
});
