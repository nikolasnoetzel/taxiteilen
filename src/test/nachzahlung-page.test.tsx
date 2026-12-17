// /nachzahlung/:topupId (D2.D7): pay an open Nachzahlung on session.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MyTopupView } from "@/integrations/supabase/types";

const state = vi.hoisted(() => ({
  user: { id: "u1" } as { id: string } | null,
  loading: false,
  topup: null as unknown,
  refetch: vi.fn(),
  topupCheckout: vi.fn(),
}));

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: state.user, loading: state.loading }) }));
vi.mock("@/hooks/use-settlement", () => ({
  useMyTopup: () => ({ data: state.topup, isLoading: false, isError: false, refetch: state.refetch }),
}));
vi.mock("@/lib/api", () => ({ api: { topupCheckout: state.topupCheckout } }));

import Nachzahlung, { PAID_POLL_ATTEMPTS } from "@/pages/Nachzahlung";

const nb = (s: string) => new RegExp(s.replace(/ €/g, "\\s€").replace(/[().]/g, (c) => `\\${c}`));

const TOPUP: MyTopupView = {
  id: "t1",
  ride_group_id: "g1",
  amount_cents: 518,
  share_cents: 450,
  fee_cents: 68,
  status: "action_required",
  due_at: "2026-12-30T10:00:00Z",
  paid_via: null,
  payable: true,
  succeeded_at: null,
  hub_name: "Flughafen Hamburg",
  hub_code: "HAM",
  city_name: "Kiel",
  city_slug: "kiel",
  direction: "to_hub",
  departure_at: "2026-12-20T05:00:00Z",
};

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/nachzahlung/:topupId" element={<Nachzahlung />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  state.user = { id: "u1" };
  state.loading = false;
  state.topup = { ...TOPUP };
  state.refetch.mockReset();
  state.topupCheckout.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("Nachzahlung page", () => {
  it("shows the open amount with its parts and pays through topup-checkout", async () => {
    state.topupCheckout.mockResolvedValue({ url: "https://checkout.example/session" });
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, set href(v: string) { assign(v); } } });
    renderAt("/nachzahlung/t1");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nachzahlung für deine Fahrt");
    expect(screen.getByTestId("topup-amount")).toHaveTextContent(nb("5,18 €"));
    expect(screen.getByText(/Kiel → Flughafen Hamburg/)).toBeInTheDocument();
    expect(screen.getByText(nb("4,50 €"))).toBeInTheDocument();
    expect(screen.getByText(nb("0,68 €"))).toBeInTheDocument();
    expect(screen.getByText(/auch der Initiator/)).toBeInTheDocument();
    expect(screen.getByText(/Bitte zahl bis/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: nb("5,18 € bezahlen") }));
    await waitFor(() => expect(state.topupCheckout).toHaveBeenCalledWith("t1"));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.example/session"));
    Object.defineProperty(window, "location", { configurable: true, value: original });
  });

  it("names the block after the deadline", () => {
    state.topup = { ...TOPUP, status: "defaulted" };
    renderAt("/nachzahlung/t1");
    expect(screen.getByText(/keine Fahrten buchen oder anlegen/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /bezahlen/ })).toBeInTheDocument();
  });

  it("shows the server message when the checkout is refused", async () => {
    state.topupCheckout.mockRejectedValue(new Error("Diese Nachzahlung ist schon bezahlt. Danke!"));
    renderAt("/nachzahlung/t1");
    fireEvent.click(screen.getByRole("button", { name: /bezahlen/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("schon bezahlt");
    expect(state.refetch).toHaveBeenCalled();
  });

  it("thanks the rider once the payment is recorded", () => {
    state.topup = { ...TOPUP, status: "succeeded", paid_via: "checkout", payable: false };
    renderAt("/nachzahlung/t1?bezahlt=1");
    expect(screen.getByText(nb("Danke, deine Nachzahlung über 5,18 € ist da."), { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /bezahlen/ })).toBeNull();
  });

  it("after the return from Checkout asks again a few times, then says it is on the way", async () => {
    vi.useFakeTimers();
    state.topup = { ...TOPUP, status: "action_required" };
    renderAt("/nachzahlung/t1?bezahlt=1");
    expect(screen.getByText(/Wir warten auf die Bestätigung/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /bezahlen/ })).toBeNull();
    for (let i = 0; i < PAID_POLL_ATTEMPTS; i++) {
      await act(async () => {
        vi.advanceTimersByTime(3_000);
      });
    }
    expect(state.refetch).toHaveBeenCalledTimes(PAID_POLL_ATTEMPTS);
    expect(screen.getByText(/Deine Zahlung ist unterwegs/)).toBeInTheDocument();
  });

  it("says when nothing is to be paid", () => {
    state.topup = { ...TOPUP, status: "scheduled", payable: false };
    renderAt("/nachzahlung/t1");
    expect(screen.getByText(/Du musst nichts tun/)).toBeInTheDocument();
    state.topup = { ...TOPUP, status: "waived", payable: false };
    renderAt("/nachzahlung/t1");
    expect(screen.getByText(/musst du nicht zahlen/)).toBeInTheDocument();
  });

  it("does not reveal whether someone else's top-up exists", () => {
    state.topup = null;
    renderAt("/nachzahlung/t1");
    expect(screen.getByText(/gibt es nicht oder sie gehört zu einem anderen Konto/)).toBeInTheDocument();
  });

  it("sends signed-out visitors to the login and back", () => {
    state.user = null;
    renderAt("/nachzahlung/t1?bezahlt=1");
    expect(screen.getByTestId("where")).toHaveTextContent(
      `/auth?redirect=${encodeURIComponent("/nachzahlung/t1?bezahlt=1")}`,
    );
  });
});
