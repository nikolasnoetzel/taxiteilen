// The /konto page (src/pages/Konto.tsx) with the Supabase client, the edge
// function wrappers and the ride hooks mocked: what it shows, what it sends.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MyAccountRow, MyPaymentRow } from "@/integrations/supabase/types";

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
  payments: [] as unknown[],
  paymentRanges: [] as Array<[number, number]>,
  myRides: [] as unknown[],
}));

const REFUNDED: MyPaymentRow = {
  id: "p1",
  amount_cents: 2550,
  status: "refunded",
  paid_at: "2026-12-02T10:00:00Z",
  refunded_at: "2026-12-03T10:00:00Z",
  created_at: "2026-12-02T09:59:00Z",
  memberships: { status: "cancelled_free" },
  ride_groups: { id: "g1", route_id: "r1", direction: "from_hub", departure_at: "2026-12-20T10:00:00Z" },
};
const supabaseMock = vi.hoisted(() => ({
  rpc: vi.fn(async (fn: string) => (fn === "get_my_account" ? { data: [db.account], error: null } : { data: [], error: null })),
  from: vi.fn((table: string) => {
    if (table === "payments") {
      // select → eq → not → order… → range (usePaymentHistory)
      const chain: Record<string, unknown> = {};
      for (const name of ["select", "eq", "not", "order"]) chain[name] = () => chain;
      chain.range = async (from: number, to: number) => {
        db.paymentRanges.push([from, to]);
        return { data: db.payments.slice(from, to + 1), error: null };
      };
      return chain;
    }
    return {
      update: (patch: Record<string, unknown>) => ({
        eq: async () => {
          if (db.updateError) return { error: db.updateError };
          db.updates.push(patch);
          return { error: null };
        },
      }),
    };
  }),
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
  // Bezahlen reads payments itself (usePaymentHistory); Benachrichtigungen
  // only looks for a running receipt ride
  useMyRides: () => ({ isLoading: false, isError: false, data: db.myRides }),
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
  db.payments = [REFUNDED];
  db.paymentRanges = [];
  db.myRides = [];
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
    // Describes what the app shows, no promise about what others can never read
    expect(screen.getByText(/So zeigen wir dich den anderen in einer Fahrt/)).toBeInTheDocument();
    expect(screen.queryByText(/sehen die anderen nur/)).not.toBeInTheDocument();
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
    const link = await screen.findByRole("link", { name: /Hamburg Flughafen → Kiel/ });
    expect(link).toHaveAttribute("href", "/fahrt/g1");
    expect(within(link).getByText("Erstattet")).toBeInTheDocument();
    expect(within(link).getByText("Erstattet am 03.12.2026")).toBeInTheDocument();
    expect(within(link).getByText(/25,50/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mehr laden" })).not.toBeInTheDocument();
  });

  it("loads older payments page by page", async () => {
    db.payments = Array.from({ length: 21 }, (_, i) => ({
      ...REFUNDED,
      id: `p${i}`,
      ride_groups: { ...REFUNDED.ride_groups!, id: `g${i}` },
    }));
    renderKonto();
    await ready();
    await screen.findAllByRole("link", { name: /Hamburg Flughafen → Kiel/ });
    expect(screen.getAllByRole("link", { name: /Hamburg Flughafen → Kiel/ })).toHaveLength(20);
    fireEvent.click(screen.getByRole("button", { name: "Mehr laden" }));
    await waitFor(() => expect(screen.getAllByRole("link", { name: /Hamburg Flughafen → Kiel/ })).toHaveLength(21));
    expect(db.paymentRanges).toEqual([[0, 19], [20, 39]]);
    expect(screen.queryByRole("button", { name: "Mehr laden" })).not.toBeInTheDocument();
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

  it("keeps an unsaved name while the phone number is saved", async () => {
    renderKonto();
    await ready();
    fireEvent.change(screen.getByLabelText("Vor- und Nachname"), { target: { value: "Anna Neumann" } });
    fireEvent.change(screen.getByLabelText(/Handynummer/), { target: { value: "0160 9876543" } });
    fireEvent.click(screen.getByRole("button", { name: "Nummer speichern" }));
    await settle();
    expect(db.updates).toEqual([{ phone: "+491609876543" }]);
    expect(screen.getByLabelText("Vor- und Nachname")).toHaveValue("Anna Neumann");
    expect(screen.getByRole("button", { name: "Name speichern" })).toBeEnabled();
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
    // no receipt ride, model off: today's sentence only
    expect(screen.queryByText(/Taxibeleg/)).toBeNull();
  });

  it("names the receipt mails as always sent while one of the user's receipt rides runs", async () => {
    db.myRides = [{ group: { settlement_model: "receipt", status: "locked" } }];
    renderKonto();
    await ready();
    expect(screen.getByText(/bekommst du außerdem immer alle E-Mails zum Taxibeleg/)).toBeInTheDocument();
    expect(screen.getByText(/Taxameter/)).toBeInTheDocument();
  });

  async function startChange() {
    apiMock.startEmailChange.mockResolvedValue({
      ok: true,
      email: "neu@example.de",
      old_email: "anna@example.de",
      expires_in_seconds: 1800,
    });
    renderKonto();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "E-Mail-Adresse ändern" }));
    fireEvent.change(screen.getByLabelText("Neue E-Mail-Adresse"), { target: { value: "neu@example.de" } });
    fireEvent.change(screen.getByLabelText("Aktuelles Passwort"), { target: { value: "geheim123" } });
    fireEvent.click(screen.getByRole("button", { name: "Code senden" }));
    await settle();
    expect(apiMock.startEmailChange).toHaveBeenCalledWith("neu@example.de", "geheim123");
  }

  it("changes the e-mail address only with the codes sent to the new and to the current address", async () => {
    apiMock.confirmEmailChange.mockResolvedValue({ ok: true, email: "neu@example.de" });
    await startChange();
    const hint = screen.getByText(/8-stelligen Code an deine neue Adresse/);
    expect(hint).toHaveTextContent("neu@example.de");
    expect(hint).toHaveTextContent("anna@example.de");

    const codeNew = screen.getByLabelText("Code an die neue Adresse");
    const codeOld = screen.getByLabelText("Code an deine bisherige Adresse");
    expect(codeNew).toHaveAttribute("autocomplete", "one-time-code");
    expect(codeOld).toHaveAttribute("autocomplete", "one-time-code");
    // One code alone is not enough: nothing is sent yet
    fireEvent.paste(codeNew, { clipboardData: { getData: () => "Dein Code: 1234 5678" } });
    await settle();
    expect(apiMock.confirmEmailChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Codes bestätigen" })).toBeDisabled();

    fireEvent.paste(codeOld, { clipboardData: { getData: () => "87654321" } });
    await settle();
    expect(apiMock.confirmEmailChange).toHaveBeenCalledWith("12345678", "87654321");
    expect(supabaseMock.auth.refreshSession).toHaveBeenCalled();
    expect(screen.queryByLabelText("Code an die neue Adresse")).not.toBeInTheDocument();
  });

  it("shows a wrong code inline and keeps the step open", async () => {
    apiMock.confirmEmailChange.mockRejectedValue(new Error("Der Code für deine bisherige Adresse stimmt nicht."));
    await startChange();
    const codeNew = screen.getByLabelText("Code an die neue Adresse");
    const codeOld = screen.getByLabelText("Code an deine bisherige Adresse");
    fireEvent.change(codeNew, { target: { value: "12345678" } });
    fireEvent.change(codeOld, { target: { value: "1234567" } });
    expect(screen.getByRole("button", { name: "Codes bestätigen" })).toBeDisabled();
    fireEvent.change(codeOld, { target: { value: "12345670" } });
    fireEvent.click(screen.getByRole("button", { name: "Codes bestätigen" }));
    await settle();
    expect(apiMock.confirmEmailChange).toHaveBeenCalledWith("12345678", "12345670");
    expect(screen.getByRole("alert")).toHaveTextContent("bisherige Adresse stimmt nicht");
    expect(screen.getByLabelText("Code an deine bisherige Adresse")).toBeInTheDocument();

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
