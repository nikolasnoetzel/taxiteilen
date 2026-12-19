// The code step on /auth (src/pages/Auth.tsx): re-entry from the login form,
// sign-ins from another tab, and the way out after a used-up sign-up code.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

// A tiny auth store: tests sign a user in "from elsewhere" like AuthContext's
// onAuthStateChange would (another tab's session through shared storage)
const authStore = {
  user: null as { id: string } | null,
  listeners: new Set<() => void>(),
  set(user: { id: string } | null) {
    this.user = user;
    this.listeners.forEach((l) => l());
  },
};

const OTP_EXPIRED = { error: { name: "AuthApiError", status: 403, code: "otp_expired" } };
const supabaseAuth = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  verifyOtp: vi.fn(),
}));
const apiMock = vi.hoisted(() => ({
  signUp: vi.fn(),
  resendConfirmation: vi.fn(),
  recoverPassword: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: supabaseAuth } }));
vi.mock("@/lib/api", () => ({ api: apiMock }));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => {
    const user = useSyncExternalStore(
      (l) => {
        authStore.listeners.add(l);
        return () => authStore.listeners.delete(l);
      },
      () => authStore.user,
    );
    return { user, session: null, loading: false, signOut: async () => {} };
  },
}));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));

// jsdom has neither (Radix's Checkbox measures itself; a new step scrolls up)
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
window.scrollTo = () => {};

const { default: Auth } = await import("@/pages/Auth");

/** Every page the router showed outside /auth, in order. */
const visited: string[] = [];

function Where() {
  const location = useLocation();
  const here = location.pathname + location.search;
  if (visited[visited.length - 1] !== here) visited.push(here);
  return <p data-testid="where">{here}</p>;
}

function renderAuth(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/auth" element={<Auth />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

const settle = () => act(async () => {});
const codeInput = () => screen.getByLabelText("Code aus der E-Mail") as HTMLInputElement;

async function signUp() {
  apiMock.signUp.mockResolvedValue({ ok: true });
  renderAuth("/auth?mode=signup&redirect=/fahrt/abc");
  fireEvent.change(screen.getByLabelText("Vor- und Nachname"), { target: { value: "Anna Beispiel" } });
  fireEvent.change(screen.getByLabelText("E-Mail"), { target: { value: "anna@example.de" } });
  fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "geheim1234" } });
  for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
  fireEvent.click(screen.getByRole("button", { name: "Konto erstellen" }));
  await settle();
  codeInput();
}

describe("Auth code step", () => {
  afterEach(() => {
    authStore.user = null;
    visited.length = 0;
    vi.clearAllMocks();
  });

  it("lets an unconfirmed account enter the code it already has, and resends as sign-up", async () => {
    supabaseAuth.signInWithPassword.mockResolvedValue({ error: { code: "email_not_confirmed", message: "Email not confirmed" } });
    apiMock.resendConfirmation.mockResolvedValue({ ok: true });
    renderAuth("/auth?redirect=/fahrt/abc");
    fireEvent.change(screen.getByLabelText("E-Mail"), { target: { value: "anna@example.de" } });
    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "geheim1234" } });
    fireEvent.click(screen.getByRole("button", { name: "Anmelden" }));
    await settle();

    fireEvent.click(screen.getByRole("button", { name: "Code eingeben" }));
    expect(codeInput()).toBeInTheDocument();
    expect(screen.getByText(/Gib den Code aus unserer E-Mail an/)).toHaveTextContent("anna@example.de");
    // No mail was sent to get here
    expect(apiMock.resendConfirmation).not.toHaveBeenCalled();
    expect(apiMock.recoverPassword).not.toHaveBeenCalled();

    const resend = screen.getByRole("button", { name: "Code erneut senden" });
    expect(resend).toBeEnabled();
    fireEvent.click(resend);
    await settle();
    // The sign-up resend, never auth-recover (it would replace the new password)
    expect(apiMock.resendConfirmation).toHaveBeenCalledWith("anna@example.de", "geheim1234", "/fahrt/abc");
    expect(apiMock.recoverPassword).not.toHaveBeenCalled();
  });

  it("asks for the AGB, the privacy notice and the age separately (AGB § 3 Abs. 1, 2)", async () => {
    apiMock.signUp.mockResolvedValue({ ok: true });
    renderAuth("/auth?mode=signup");
    fireEvent.change(screen.getByLabelText("Vor- und Nachname"), { target: { value: "Anna Beispiel" } });
    fireEvent.change(screen.getByLabelText("E-Mail"), { target: { value: "anna@example.de" } });
    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "geheim1234" } });
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(3);
    expect(screen.getByText(/Ich akzeptiere die/)).toHaveTextContent("Ich akzeptiere die AGB.");
    expect(screen.getByText(/zur Kenntnis genommen/)).toHaveTextContent("Ich habe die Datenschutzerklärung zur Kenntnis genommen.");
    expect(screen.getByText("Ich bin mindestens 18 Jahre alt.")).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "Konto erstellen" });
    // Each box alone is not enough
    for (const box of boxes) {
      fireEvent.click(box);
      expect(submit).toBeDisabled();
      fireEvent.click(box);
    }
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    expect(submit).toBeDisabled();
    fireEvent.click(boxes[2]);
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await settle();
    expect(apiMock.signUp).toHaveBeenCalledWith(expect.objectContaining({
      terms_accepted: true,
      privacy_acknowledged: true,
      age_confirmed: true,
      terms_version: "receipt-2",
    }));
  });

  it("moves on when the account is signed in from another tab", async () => {
    await signUp();
    act(() => authStore.set({ id: "u1" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/fahrt/abc");
  });

  it("lets its own check decide where to go (a recovery code → /reset-password)", async () => {
    supabaseAuth.verifyOtp.mockImplementation(async ({ type }: { type: string }) => {
      if (type !== "recovery") return OTP_EXPIRED;
      // The session appears before verifyOtp resolves, as with auth-js
      authStore.set({ id: "u1" });
      await Promise.resolve();
      return { error: null };
    });
    await signUp();
    fireEvent.change(codeInput(), { target: { value: "482913" } });
    await settle();
    // Straight there: not first to the redirect because the session appeared
    expect(visited).toEqual(["/reset-password?next=%2Ffahrt%2Fabc"]);
  });

  it("points to the login after a used-up sign-up code, keeping address and password", async () => {
    supabaseAuth.verifyOtp.mockResolvedValue(OTP_EXPIRED);
    await signUp();
    expect(screen.queryByText(/tipp auf den Link/)).toBeNull();
    fireEvent.change(codeInput(), { target: { value: "482913" } });
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Dieser Code stimmt nicht oder gilt nicht mehr");
    fireEvent.click(screen.getByRole("button", { name: "Mit Passwort anmelden" }));
    expect(screen.getByRole("heading", { name: "Willkommen zurück" })).toBeInTheDocument();
    expect(screen.getByLabelText("E-Mail")).toHaveValue("anna@example.de");
    expect(screen.getByLabelText("Passwort")).toHaveValue("geheim1234");
  });

  it("offers no login shortcut in the password-reset flow", async () => {
    supabaseAuth.verifyOtp.mockResolvedValue(OTP_EXPIRED);
    apiMock.recoverPassword.mockResolvedValue({ ok: true });
    renderAuth("/auth?forgot=1");
    fireEvent.change(screen.getByLabelText("E-Mail"), { target: { value: "anna@example.de" } });
    fireEvent.click(screen.getByRole("button", { name: "Code senden" }));
    await settle();
    fireEvent.change(codeInput(), { target: { value: "482913" } });
    await settle();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mit Passwort anmelden" })).toBeNull();
  });
});
