// The /konto page (src/pages/Konto.tsx) with the Supabase client, the edge
// function wrappers and the ride hooks mocked: what it shows, what it sends.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MyAccountRow } from "@/integrations/supabase/types";

const ACCOUNT: MyAccountRow = {
  user_id: "user-1",
  full_name: "Anna Schmidt",
  email: "anna@example.de",
  phone: "+491711234567",
  reminder_emails: true,
  terms_accepted_at: "2026-11-01T10:00:00Z",
  created_at: "2026-11-01T10:00:00Z",
  has_payment_customer: true,
  has_connect_account: false,
  connect_onboarding_complete: false,
  initiated_rides: 0,
};

const db = vi.hoisted(() => ({
  account: null as unknown,
  updates: [] as Array<Record<string, unknown>>,
  updateError: null as null | { code: string; message: string },
}));
const supabaseMock = vi.hoisted(() => ({
  rpc: vi.fn(async (fn: string) => (fn === "get_my_account" ? { data: [db.account], error: null } : { data: [], error: null })),
  from: vi.fn(() => ({
    update: (patch: Record<string, unknown>) => ({
      eq: async () => {
        if (db.updateError) return { error: db.updateError };
        db.updates.push(patch);
        return { error: null };
      },
    }),
  })),
  auth: {
    refreshSession: vi.fn(async () => ({ data: {}, error: null })),
    signOut: vi.fn(async () => ({ error: null })),
    verifyOtp: vi.fn(),
  },
}));
const apiMock = vi.hoisted(() => ({
  startEmailChange: vi.fn(),
  confirmEmailChange: vi.fn(),
  cancelEmailChange: vi.fn(async () => ({ ok: true })),
  changePassword: vi.fn(),
  recoverPassword: vi.fn(),
  customerPortal: vi.fn(),
  exportMyData: vi.fn(),
  checkAccountDeletion: vi.fn(),
  deleteAccount: vi.fn(),
}));
const authMock = vi.hoisted(() => ({
  signOutEverywhere: vi.fn(async () => true),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: supabaseMock }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: apiMock,
}));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "anna@example.de" },
    session: null,
    loading: false,
    signOut: async () => {},
    signOutEverywhere: authMock.signOutEverywhere,
  }),
}));
vi.mock("@/hooks/use-rides", () => ({
  useMyRides: () => ({
    isLoading: false,
    isError: false,
    data: [
      {
        membership: { id: "m1", status: "cancelled_free", role: "rider" },
        group: { id: "g1", route_id: "r1", direction: "from_hub", departure_at: "2026-12-20T10:00:00Z", status: "open" },
        payment: {
          id: "p1",
          amount_cents: 2550,
          status: "refunded",
          paid_at: "2026-12-02T10:00:00Z",
          refunded_at: "2026-12-03T10:00:00Z",
          created_at: "2026-12-02T09:59:00Z",
        },
      },
    ],
  }),
}));
vi.mock("@/hooks/use-routes", () => ({
  useRoutes: () => ({
    data: [{ id: "r1", hub: { name: "Hamburg Flughafen" }, city: { name: "Kiel" } }],
  }),
}));
vi.mock("@/components/ConnectStatus", () => ({ ConnectStatus: () => <p>Zahlungsempfang (Stub)</p> }));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));

// jsdom lacks these (Radix dialogs/checkbox measure themselves)
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
window.scrollTo = () => {};

const { default: Konto } = await import("@/pages/Konto");

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

function renderKonto() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/konto"]}>
        <Routes>
          <Route path="/konto" element={<Konto />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const settle = () => act(async () => {});
// The page has loaded the account once the name field is there
const ready = () => screen.findByLabelText("Vor- und Nachname");

beforeEach(() => {
  db.account = { ...ACCOUNT };
  db.updates = [];
  db.updateError = null;
  vi.clearAllMocks();
});
afterEach(() => vi.useRealTimers());

describe("/konto", () => {
  it("shows the sections, the public name and who sees the number", async () => {
    renderKonto();
    await ready();
    expect(screen.getByRole("heading", { level: 1, name: "Mein Konto" })).toBeInTheDocument();
    for (const name of ["Persönliches", "Anmeldung", "Bezahlen", "Benachrichtigungen", "Datenschutz"]) {
      expect(screen.getByRole("heading", { level: 2, name })).toBeInTheDocument();
    }
    // No Connect account, no offered ride: no payouts section
    expect(screen.queryByRole("heading", { level: 2, name: "Auszahlungen" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Vor- und Nachname")).toHaveValue("Anna Schmidt");
    expect(screen.getByText("Anna S.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Handynummer/)).toHaveValue("0171 1234567");
    expect(screen.getByText(/ab 24 Stunden vor der Abfahrt bis 6\s+Stunden danach/)).toBeInTheDocument();
  });

  it("shows payouts for people who offered a ride", async () => {
    db.account = { ...ACCOUNT, initiated_rides: 1 };
    renderKonto();
    await ready();
    expect(screen.getByRole("heading", { level: 2, name: "Auszahlungen" })).toBeInTheDocument();
    expect(screen.getByText("Zahlungsempfang (Stub)")).toBeInTheDocument();
  });

  it("lists the own payments with status and refund date", async () => {
    renderKonto();
    await ready();
    const link = screen.getByRole("link", { name: /Hamburg Flughafen → Kiel/ });
    expect(link).toHaveAttribute("href", "/fahrt/g1");
    expect(within(link).getByText("Erstattet")).toBeInTheDocument();
    expect(within(link).getByText("Erstattet am 03.12.2026")).toBeInTheDocument();
    expect(within(link).getByText(/25,50/)).toBeInTheDocument();
  });

  it("saves a phone number in E.164 and refuses one that is not a number", async () => {
    renderKonto();
    await ready();
    const field = screen.getByLabelText(/Handynummer/);
    fireEvent.change(field, { target: { value: "12ab" } });
    fireEvent.click(screen.getByRole("button", { name: "Nummer speichern" }));
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(/gültige Handynummer/);
    expect(db.updates).toEqual([]);

    fireEvent.change(field, { target: { value: "0049 (0)160 9876543" } });
    fireEvent.click(screen.getByRole("button", { name: "Nummer speichern" }));
    await settle();
    expect(db.updates).toEqual([{ phone: "+491609876543" }]);
  });

  it("removes the number", async () => {
    renderKonto();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Nummer entfernen" }));
    await settle();
    expect(db.updates).toEqual([{ phone: null }]);
  });

  it("shows the database's invalid_phone in German", async () => {
    db.updateError = { code: "22023", message: "invalid_phone" };
    renderKonto();
    await ready();
    fireEvent.change(screen.getByLabelText(/Handynummer/), { target: { value: "0171 7654321" } });
    fireEvent.click(screen.getByRole("button", { name: "Nummer speichern" }));
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(/gültige Handynummer/);
  });

  it("switches reminder mails off", async () => {
    renderKonto();
    await ready();
    const toggle = screen.getByRole("switch", { name: "Erinnerungen und Hinweise per E-Mail" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);
    await settle();
    expect(db.updates).toEqual([{ reminder_emails: false }]);
    expect(screen.getByText(/bekommst du immer/)).toBeInTheDocument();
  });

  it("changes the e-mail address with the 8-digit code sent to the new address", async () => {
    apiMock.startEmailChange.mockResolvedValue({ ok: true, email: "neu@example.de", expires_in_seconds: 1800 });
    apiMock.confirmEmailChange.mockResolvedValue({ ok: true, email: "neu@example.de" });
    renderKonto();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "E-Mail-Adresse ändern" }));
    fireEvent.change(screen.getByLabelText("Neue E-Mail-Adresse"), { target: { value: "neu@example.de" } });
    fireEvent.change(screen.getByLabelText("Aktuelles Passwort"), { target: { value: "geheim123" } });
    fireEvent.click(screen.getByRole("button", { name: "Code senden" }));
    await settle();
    expect(apiMock.startEmailChange).toHaveBeenCalledWith("neu@example.de", "geheim123");
    expect(screen.getByText(/8-stelligen Code an/)).toHaveTextContent("neu@example.de");

    const code = screen.getByLabelText("Code aus der E-Mail");
    expect(code).toHaveAttribute("autocomplete", "one-time-code");
    fireEvent.paste(code, { clipboardData: { getData: () => "Dein Code: 1234 5678" } });
    await settle();
    expect(apiMock.confirmEmailChange).toHaveBeenCalledWith("12345678");
    expect(supabaseMock.auth.refreshSession).toHaveBeenCalled();
    expect(screen.queryByLabelText("Code aus der E-Mail")).not.toBeInTheDocument();
  });

  it("shows a wrong code inline and keeps the step open", async () => {
    apiMock.startEmailChange.mockResolvedValue({ ok: true, email: "neu@example.de", expires_in_seconds: 1800 });
    apiMock.confirmEmailChange.mockRejectedValue(new Error("Der Code stimmt nicht. Bitte prüfe die 8 Ziffern aus der E-Mail."));
    renderKonto();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "E-Mail-Adresse ändern" }));
    fireEvent.change(screen.getByLabelText("Neue E-Mail-Adresse"), { target: { value: "neu@example.de" } });
    fireEvent.change(screen.getByLabelText("Aktuelles Passwort"), { target: { value: "geheim123" } });
    fireEvent.click(screen.getByRole("button", { name: "Code senden" }));
    await settle();
    const code = screen.getByLabelText("Code aus der E-Mail");
    fireEvent.change(code, { target: { value: "1234567" } });
    expect(screen.getByRole("button", { name: "Code bestätigen" })).toBeDisabled();
    fireEvent.change(code, { target: { value: "12345678" } });
    fireEvent.click(screen.getByRole("button", { name: "Code bestätigen" }));
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Der Code stimmt nicht");
    expect(screen.getByLabelText("Code aus der E-Mail")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Abbrechen" }));
    await settle();
    expect(apiMock.cancelEmailChange).toHaveBeenCalled();
  });

  it("changes the password with the current one and signs the other devices out", async () => {
    apiMock.changePassword.mockResolvedValue({ ok: true });
    renderKonto();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Passwort ändern" }));
    fireEvent.change(screen.getByLabelText("Aktuelles Passwort"), { target: { value: "alt-passwort" } });
    fireEvent.change(screen.getByLabelText("Neues Passwort"), { target: { value: "neues-passwort" } });
    fireEvent.change(screen.getByLabelText("Neues Passwort wiederholen"), { target: { value: "anderes-passwort" } });
    fireEvent.click(screen.getByRole("button", { name: "Passwort ändern" }));
    expect(screen.getByRole("alert")).toHaveTextContent("stimmen nicht überein");
    expect(apiMock.changePassword).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Neues Passwort wiederholen"), { target: { value: "neues-passwort" } });
    fireEvent.click(screen.getByRole("button", { name: "Passwort ändern" }));
    await settle();
    expect(apiMock.changePassword).toHaveBeenCalledWith("alt-passwort", "neues-passwort");
    expect(supabaseMock.auth.signOut).toHaveBeenCalledWith({ scope: "others" });
  });

  it("offers a code by e-mail instead of the current password", async () => {
    apiMock.recoverPassword.mockResolvedValue({ ok: true });
    renderKonto();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Code per E-Mail schicken" }));
    await settle();
    expect(apiMock.recoverPassword).toHaveBeenCalledWith("anna@example.de");
    expect(screen.getByText(/danach legst du ein neues Passwort fest/)).toBeInTheDocument();
  });

  it("signs out everywhere after a confirmation", async () => {
    renderKonto();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Überall abmelden" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Überall abmelden" }));
    await settle();
    expect(authMock.signOutEverywhere).toHaveBeenCalled();
    expect(screen.getByTestId("where")).toHaveTextContent("/auth");
  });

  it("names what blocks the deletion and deletes nothing", async () => {
    apiMock.checkAccountDeletion.mockResolvedValue({
      can_delete: false,
      blockers: [{ code: "upcoming_ride", message: "Du hast noch eine anstehende Fahrt." }],
    });
    renderKonto();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Konto löschen" }));
    await settle();
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText("Noch nicht möglich")).toBeInTheDocument();
    expect(within(dialog).getByText("Du hast noch eine anstehende Fahrt.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Endgültig löschen" })).not.toBeInTheDocument();
    expect(apiMock.deleteAccount).not.toHaveBeenCalled();
  });

  it("deletes only after the second confirmation, then signs out and leaves", async () => {
    apiMock.checkAccountDeletion.mockResolvedValue({ can_delete: true, blockers: [] });
    apiMock.deleteAccount.mockResolvedValue({ ok: true, deleted: true });
    renderKonto();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Konto löschen" }));
    await settle();
    const dialog = screen.getByRole("alertdialog");
    const final = within(dialog).getByRole("button", { name: "Endgültig löschen" });
    expect(final).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("checkbox"));
    expect(final).toBeEnabled();
    fireEvent.click(final);
    await settle();
    expect(apiMock.deleteAccount).toHaveBeenCalledTimes(1);
    expect(supabaseMock.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/$/);
  });

  it("opens the Stripe portal for saved cards", async () => {
    apiMock.customerPortal.mockResolvedValue({ url: "https://billing.stripe.test/session" });
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...original, set href(v: string) { assign(v); } },
    });
    try {
      renderKonto();
      await ready();
      fireEvent.click(screen.getByRole("button", { name: "Gespeicherte Karten verwalten" }));
      await settle();
      expect(apiMock.customerPortal).toHaveBeenCalled();
      expect(assign).toHaveBeenCalledWith("https://billing.stripe.test/session");
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });
});
