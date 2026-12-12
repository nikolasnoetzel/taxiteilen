// App page flows found in the live audit: the signed-out redirect of
// /dashboard (F14), the sign-in link of /fahrt-erstellen (F15), error vs. not
// found on /fahrt/:id and /suche (F17, F12) and the dated search (F18, F19).
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const ROUTE_ID = "fe421522-4c94-4536-87d9-6ae61c7b03cd";
const RIDE_ID = "4c705a5c-1111-4222-8333-444455556666";

const hooks = vi.hoisted(() => ({
  useRideDetail: vi.fn(),
  useRideSearch: vi.fn(),
  useMyRides: vi.fn(() => ({ data: [], isLoading: false })),
}));
vi.mock("@/hooks/use-rides", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-rides")>()),
  ...hooks,
}));

/** One route (Flughafen München ↔ München), enough for the pages' lookups. */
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
vi.mock("@/hooks/use-profile", () => ({ useProfile: () => ({ data: null }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/SearchBar", () => ({ SearchBar: () => null }));
vi.mock("@/components/RideCard", () => ({ RideCard: () => <p>Fahrt</p> }));

const { default: Dashboard } = await import("@/pages/Dashboard");
const { default: CreateRide } = await import("@/pages/CreateRide");
const { default: RideDetail } = await import("@/pages/RideDetail");
const { default: SearchResults } = await import("@/pages/SearchResults");

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

function renderAt(path: string, element: JSX.Element, pattern: string) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={pattern} element={element} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.clearAllMocks();
  document.title = "";
});

describe("/dashboard signed out (F14)", () => {
  it("replaces itself with the login, so Back returns to the page before", async () => {
    const router = createMemoryRouter(
      [
        { path: "/faq", element: <p>FAQ</p> },
        { path: "/dashboard", element: <Dashboard /> },
        { path: "/auth", element: <Where /> },
      ],
      { initialEntries: ["/faq", "/dashboard"], initialIndex: 1 },
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await act(async () => {});
    expect(router.state.location.pathname + router.state.location.search).toBe("/auth?redirect=%2Fdashboard");
    expect(router.state.historyAction).toBe("REPLACE");

    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/faq");
    expect(screen.getByText("FAQ")).toBeInTheDocument();
  });
});

describe("/fahrt-erstellen signed out (F15)", () => {
  it("keeps route, direction and day through the sign-in", () => {
    const query = `route=${ROUTE_ID}&richtung=from_hub&datum=2026-12-20`;
    renderAt(`/fahrt-erstellen?${query}`, <CreateRide />, "/fahrt-erstellen");
    const link = screen.getByRole("link", { name: "Anmelden" });
    const target = new URL(link.getAttribute("href")!, "https://example.test");
    expect(target.pathname).toBe("/auth");
    expect(target.searchParams.get("redirect")).toBe(`/fahrt-erstellen?${query}`);
  });

  it("links to the plain page without presets", () => {
    renderAt("/fahrt-erstellen", <CreateRide />, "/fahrt-erstellen");
    expect(screen.getByRole("link", { name: "Anmelden" })).toHaveAttribute(
      "href",
      `/auth?redirect=${encodeURIComponent("/fahrt-erstellen")}`,
    );
  });
});

describe("/fahrt/:id (F12, F17)", () => {
  const idle = { data: undefined, isLoading: false, isError: false, isFetching: false, refetch: vi.fn() };

  it("says 'not found' with a heading and a tab title when there is no such ride", () => {
    hooks.useRideDetail.mockReturnValue({ ...idle, data: null });
    renderAt(`/fahrt/${RIDE_ID}`, <RideDetail />, "/fahrt/:id");
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Fahrt nicht gefunden" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Zur Suche" })).toHaveAttribute("href", "/suche");
    expect(document.title).toBe("Fahrt nicht gefunden | TaxiTeilen");
  });

  it("does not call a failed request a missing ride, and offers a retry", () => {
    const refetch = vi.fn();
    hooks.useRideDetail.mockReturnValue({ ...idle, isError: true, refetch });
    renderAt(`/fahrt/${RIDE_ID}`, <RideDetail />, "/fahrt/:id");
    expect(screen.getByRole("heading", { level: 1, name: "Fahrt konnte nicht geladen werden" })).toBeInTheDocument();
    expect(screen.queryByText(/nicht gefunden/)).toBeNull();
    expect(document.title).not.toBe("Fahrt nicht gefunden | TaxiTeilen");
    fireEvent.click(screen.getByRole("button", { name: /Erneut versuchen/ }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});

describe("/suche (F17, F18, F19)", () => {
  const ride = { id: RIDE_ID, route_id: ROUTE_ID };
  const loaded = (data: unknown[] | undefined, extra: object = {}) => ({
    data,
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
    ...extra,
  });

  it("does not send a malformed route id or day to the database", () => {
    hooks.useRideSearch.mockReturnValue(loaded([]));
    renderAt("/suche?route=not-a-uuid&richtung=sideways&datum=2026-02-30", <SearchResults />, "/suche");
    expect(hooks.useRideSearch).toHaveBeenCalledWith({ routeId: undefined, direction: undefined, date: undefined });
  });

  it("shows a failed search as an error with a retry, not as 'no rides yet'", () => {
    const refetch = vi.fn();
    hooks.useRideSearch.mockReturnValue(loaded(undefined, { isError: true, refetch }));
    renderAt(`/suche?route=${ROUTE_ID}&richtung=from_hub`, <SearchResults />, "/suche");
    expect(screen.getByText("Fahrten konnten nicht geladen werden")).toBeInTheDocument();
    expect(screen.queryByText(/Noch keine Fahrt/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Erneut versuchen/ }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("says only the picked day is empty and links to all days", () => {
    hooks.useRideSearch.mockReturnValue(loaded([]));
    renderAt(`/suche?route=${ROUTE_ID}&richtung=from_hub&datum=2026-12-20`, <SearchResults />, "/suche");
    expect(screen.getByRole("heading", { name: /^Keine Fahrt am So\., 20\. Dez\./ })).toBeInTheDocument();
    expect(screen.queryByText("Noch keine Fahrt auf dieser Strecke")).toBeNull();
    expect(screen.getByRole("link", { name: "Alle Termine ansehen" })).toHaveAttribute(
      "href",
      `/suche?route=${ROUTE_ID}&richtung=from_hub`,
    );
    expect(screen.getByRole("link", { name: /Fahrt anbieten/ })).toHaveAttribute(
      "href",
      `/fahrt-erstellen?route=${ROUTE_ID}&richtung=from_hub&datum=2026-12-20`,
    );
  });

  it("keeps 'Noch keine Fahrt auf dieser Strecke' for a search without a day", () => {
    hooks.useRideSearch.mockReturnValue(loaded([]));
    renderAt(`/suche?route=${ROUTE_ID}&richtung=from_hub`, <SearchResults />, "/suche");
    expect(screen.getByRole("heading", { name: "Noch keine Fahrt auf dieser Strecke" })).toBeInTheDocument();
  });

  it("keeps the picked day in 'Biete deine eigene Fahrt an'", () => {
    hooks.useRideSearch.mockReturnValue(loaded([ride]));
    renderAt(`/suche?route=${ROUTE_ID}&richtung=from_hub&datum=2026-12-13`, <SearchResults />, "/suche");
    expect(screen.getByText("1 Fahrt gefunden")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Biete deine eigene Fahrt an" })).toHaveAttribute(
      "href",
      `/fahrt-erstellen?route=${ROUTE_ID}&richtung=from_hub&datum=2026-12-13`,
    );
  });
});
