import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  config: null as unknown,
  configError: null as unknown,
  accepted: false,
  profile: { terms_accepted_at: "2026-01-01T00:00:00Z" } as { terms_accepted_at: string | null },
  profileUpdate: vi.fn(),
  acceptTerms: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const chain = (result: unknown) => {
    const c: Record<string, unknown> = {};
    c.select = () => c;
    c.eq = () => c;
    c.maybeSingle = async () => result;
    return c;
  };
  return {
    supabase: {
      functions: { invoke: vi.fn() },
      rpc: (...args: unknown[]) => {
        state.rpc(...args);
        return Promise.resolve({ data: state.config, error: state.configError });
      },
      from: (table: string) => {
        if (table === "terms_acceptances") return chain({ data: state.accepted ? { version: "receipt-1" } : null, error: null });
        return {
          update: (v: unknown) => {
            state.profileUpdate(v);
            return { eq: async () => ({ error: null }) };
          },
        };
      },
    },
  };
});
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" }, signOut: vi.fn(), loading: false }) }));
vi.mock("@/hooks/use-profile", () => ({ useProfile: () => ({ data: state.profile }) }));
vi.mock("@/lib/api", async (orig) => {
  const real = await orig<typeof import("@/lib/api")>();
  return { ...real, api: { ...real.api, acceptTerms: state.acceptTerms } };
});

import TermsGate from "@/components/TermsGate";
import { requestTermsConsent } from "@/lib/terms-request";

function renderGate() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TermsGate />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("TermsGate and the receipt switch (H.3, dark launch)", () => {
  beforeEach(() => {
    state.config = null;
    state.configError = { message: "function get_settlement_public_config does not exist" };
    state.accepted = false;
    state.profile = { terms_accepted_at: "2026-01-01T00:00:00Z" };
    state.profileUpdate.mockReset();
    state.acceptTerms.mockReset().mockResolvedValue({ version: "receipt-1", accepted: true });
    state.rpc.mockReset();
  });

  it("switch off (or RPC missing): nothing for users who accepted, no terms read", async () => {
    renderGate();
    await waitFor(() => expect(state.rpc).toHaveBeenCalledWith("get_settlement_public_config", undefined));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("switch off: the old consent dialog writes the profile as before", async () => {
    state.profile = { terms_accepted_at: null };
    renderGate();
    expect(await screen.findByText("Fast geschafft")).toBeInTheDocument();
    // AGB § 3 Abs. 1, 2: AGB, privacy notice and age, each on its own
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(3);
    expect(screen.getByText("Ich bin mindestens 18 Jahre alt.")).toBeInTheDocument();
    expect(screen.getByText(/zur Kenntnis genommen/)).toBeInTheDocument();
    const accept = screen.getByRole("button", { name: "Akzeptieren" });
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    expect(accept).toBeDisabled();
    fireEvent.click(boxes[2]);
    expect(accept).toBeEnabled();
    fireEvent.click(accept);
    await waitFor(() => expect(state.profileUpdate).toHaveBeenCalledTimes(1));
    expect(state.acceptTerms).not.toHaveBeenCalled();
  });

  it("switch on: asks for the receipt terms once and records them server-side", async () => {
    state.config = { receipt_model_enabled: true, terms_version_receipt: "receipt-1" };
    state.configError = null;
    renderGate();
    expect(await screen.findByText("Unsere AGB haben sich geändert")).toBeInTheDocument();
    // A new version is about the AGB only; existing users need no new boxes
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Akzeptieren" }));
    await waitFor(() => expect(state.acceptTerms).toHaveBeenCalledWith("receipt-1"));
    expect(state.profileUpdate).not.toHaveBeenCalled();
  });

  it("switch on, already accepted: nothing", async () => {
    state.config = { receipt_model_enabled: true, terms_version_receipt: "receipt-1" };
    state.configError = null;
    state.accepted = true;
    renderGate();
    await waitFor(() => expect(state.rpc).toHaveBeenCalled());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("switch on: the new terms never block the app; 'Später' closes, a receipt action asks again", async () => {
    state.config = { receipt_model_enabled: true, terms_version_receipt: "receipt-1" };
    state.configError = null;
    renderGate();
    expect(await screen.findByText("Unsere AGB haben sich geändert")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Abmelden" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Später" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(state.acceptTerms).not.toHaveBeenCalled();
    // e.g. join-ride answered terms_update_required
    await act(async () => {
      await new Promise((r) => setTimeout(r, 2));
      requestTermsConsent();
    });
    expect(await screen.findByText("Unsere AGB haben sich geändert")).toBeInTheDocument();
  });

  it("switch off: the first consent (no terms at all yet) still cannot be put off", async () => {
    state.profile = { terms_accepted_at: null };
    renderGate();
    expect(await screen.findByText("Fast geschafft")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Später" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abmelden" })).toBeInTheDocument();
  });
});
