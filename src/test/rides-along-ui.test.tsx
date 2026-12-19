// AGB § 2 Abs. 5 (gap P22): "Ich fahre selbst mit." is a mandatory checkbox
// when creating a ride. The server checks it too (create-ride, takeover-initiator;
// see terms-per-ride.sim.test.ts and settlement-lifecycle.sim.test.ts).
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const ROUTE_ID = "fe421522-4c94-4536-87d9-6ae61c7b03cd";

const route = {
  id: ROUTE_ID,
  fixed_price_cents: 9600,
  duration_min: 40,
  active: true,
  hub: { id: "hub-muc", name: "Flughafen München", city_name: "München", code: "MUC" },
  city: { id: "city-muc", name: "München" },
};
vi.mock("@/hooks/use-routes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-routes")>()),
  useRoutes: () => ({ data: [route] }),
  useRouteTaxiCompanies: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-settlement", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-settlement")>()),
  useSettlementConfig: () => ({ data: { receiptModelEnabled: false } }),
}));
vi.mock("@/hooks/use-profile", () => ({ useProfile: () => ({ data: null }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "user-1", email: "ina@example.test" }, loading: false }) }));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));

const createRide = vi.fn(async () => ({ ride_group_id: "ride-1" }));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    api: { ...actual.api, connectStatus: async () => ({ onboarded: true }), createRide: (...a: unknown[]) => createRide(...(a as [])) },
  };
});

const { default: CreateRide } = await import("@/pages/CreateRide");

function renderForm() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/fahrt-erstellen?route=${ROUTE_ID}&richtung=from_hub&datum=2026-12-20`]}>
        <Routes>
          <Route path="/fahrt-erstellen" element={<CreateRide />} />
          <Route path="/fahrt/:id" element={<p>Fahrt angelegt</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("/fahrt-erstellen: Ich fahre selbst mit (P22)", () => {
  it("publishes only after the creator confirms riding along, and sends it to the server", async () => {
    renderForm();
    const box = await screen.findByRole("checkbox", { name: "Ich fahre selbst mit." });
    const publish = screen.getAllByRole("button", { name: /Fahrt veröffentlichen/ });
    for (const b of publish) expect(b).toBeDisabled();
    fireEvent.click(box);
    for (const b of publish) expect(b).toBeEnabled();
    fireEvent.click(publish[0]);
    await waitFor(() => expect(createRide).toHaveBeenCalledTimes(1));
    expect(createRide).toHaveBeenCalledWith(expect.objectContaining({ route_id: ROUTE_ID, rides_along: true }));
    expect(await screen.findByText("Fahrt angelegt")).toBeInTheDocument();
  });
});
