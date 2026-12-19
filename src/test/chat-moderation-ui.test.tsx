// Group chat and admin moderation in the UI (Q2, P4): length limit in the
// input, "Melden" only on other members' messages that are not removed, a
// removed message shows the notice, the account panel offers
// "Verwarnung zurücknehmen" and "Sperre aufheben" only with a reason.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: "t" } } })) },
    storage: { from: vi.fn() },
  },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, loading: false }) }));
vi.mock("@/hooks/use-chat", () => ({
  useChatMessages: () => ({
    isLoading: false,
    data: [
      { id: "m1", ride_group_id: "r", user_id: "other", message: "Bin gleich da.", created_at: "2026-12-19T10:00:00Z", profile: { full_name: "Mara Muster" } },
      { id: "m2", ride_group_id: "r", user_id: "me", message: "Super.", created_at: "2026-12-19T10:01:00Z", profile: { full_name: "Ich" } },
      {
        id: "m3", ride_group_id: "r", user_id: "other", message: "Diese Nachricht wurde von TaxiTeilen entfernt.",
        created_at: "2026-12-19T10:02:00Z", removed_at: "2026-12-19T11:00:00Z", profile: { full_name: "Mara Muster" },
      },
    ],
  }),
  useSendMessage: () => ({ mutate: vi.fn(), isPending: false }),
  useReportMessage: () => ({ mutate: vi.fn(), isPending: false }),
}));

// jsdom has no scrolling (GroupChat scrolls its list to the newest message)
Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
Element.prototype.scrollIntoView = vi.fn();

import GroupChat from "@/components/GroupChat";
import { AdminModeration } from "@/components/moderation/AdminModeration";
import { CHAT_MAX_LENGTH } from "@/lib/chat";

const wrap = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe("group chat", () => {
  it("limits the input, offers Melden only on foreign messages that are still there", () => {
    wrap(<GroupChat rideGroupId="r" routeName="Kiel → Hamburg Airport" />);
    fireEvent.click(screen.getByRole("button", { name: /Gruppen-Chat/ }));
    const input = screen.getByLabelText("Nachricht an die Gruppe") as HTMLInputElement;
    expect(input.maxLength).toBe(CHAT_MAX_LENGTH);
    expect(screen.getAllByRole("button", { name: "Nachricht melden" })).toHaveLength(1);
    expect(screen.getByText("Diese Nachricht wurde von TaxiTeilen entfernt.").className).toMatch(/italic/);

    fireEvent.change(input, { target: { value: "x".repeat(950) } });
    expect(screen.getByText("Noch 50 Zeichen")).toBeTruthy();
  });

  it("the report dialog asks for a reason and a description for Sonstiges", () => {
    wrap(<GroupChat rideGroupId="r" routeName="Kiel → Hamburg Airport" />);
    fireEvent.click(screen.getByRole("button", { name: /Gruppen-Chat/ }));
    fireEvent.click(screen.getByRole("button", { name: "Nachricht melden" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Nachricht melden")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Was stimmt nicht?"), { target: { value: "other" } });
    expect((within(dialog).getByRole("button", { name: "Melden" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Werbung für einen Fahrdienst" } });
    expect((within(dialog).getByRole("button", { name: "Melden" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("admin moderation", () => {
  it("shows warnings, and the revoke and lift buttons need a reason", async () => {
    invoke.mockImplementation(async (_fn: string, opts: { body: { action: string } }) => {
      if (opts.body.action === "list_reports") return { data: { messages: [] }, error: null };
      return {
        data: {
          user: { user_id: "u1", email: "uwe@example.org", full_name: "Uwe", blocked_at: "2026-12-10T00:00:00Z", deleted_at: null, is_admin: false, own: false },
          warnings: [{
            id: "s1", reason: "late_cancel_initiator", reason_label: "Absage weniger als 24 Stunden vor der Abfahrt", ride_group_id: null,
            created_at: "2026-12-01T00:00:00Z", expires_at: "2099-12-01T00:00:00Z", revoked_at: null, revoke_reason: null, active: true,
          }],
          active_count: 1,
          ban_basis_gone: true,
          objections: { suspended_until: null, warning_sent_at: null, rejected_180d: 2, total_180d: 3 },
          future_rides: [],
          events: [],
        },
        error: null,
      };
    });
    wrap(<AdminModeration />);
    expect(await screen.findByText("Keine offenen Meldungen.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("E-Mail-Adresse oder Konto-ID"), { target: { value: "uwe@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: /Suchen/ }));
    const revoke = (await screen.findByRole("button", { name: "Verwarnung zurücknehmen" })) as HTMLButtonElement;
    const lift = screen.getByRole("button", { name: "Sperre aufheben" }) as HTMLButtonElement;
    expect(revoke.disabled).toBe(true);
    expect(lift.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Einsprüche sperren" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Begründung für die nächste Aktion"), { target: { value: "Flug annulliert, belegt." } });
    expect(revoke.disabled).toBe(false);
    expect(lift.disabled).toBe(false);
    // the objection lock stays off until the warning mail is out (§ 6 Abs. 7)
    expect((screen.getByRole("button", { name: "Einsprüche sperren" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Verwarnungen, die mitzählen: 1 von 3/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("AGB § 12 Abs. 3");
  });
});
