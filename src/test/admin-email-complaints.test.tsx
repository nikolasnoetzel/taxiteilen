// P21 admin tool: objections and reports that came by e-mail
// (AdminEmailComplaints -> admin-record-complaint).
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: invokeMock }, rpc: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { AdminEmailComplaints, complaintInput, EMAIL_OBJECTION_REASONS } from "@/components/settlement/AdminEmailComplaints";

const RIDE = "6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10";
const OBJ = "0b7c4e10-3b7d-4c11-9a0e-2d5f8b7c6f1c";

function renderTool() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AdminEmailComplaints />
    </QueryClientProvider>,
  );
}

afterEach(() => invokeMock.mockReset());

describe("complaintInput", () => {
  const base = { kind: "objection" as const, ride: ` ${RIDE} `, person: "Lena@Example.org", reason: "amount_wrong" as const, text: "", receivedAt: "" };

  it("builds an objection by e-mail address, with the arrival time when given", () => {
    expect(complaintInput(base)).toEqual({ action: "objection", ride_group_id: RIDE, email: "Lena@Example.org", reason_code: "amount_wrong" });
    const at = complaintInput({ ...base, receivedAt: "2026-12-16T10:30", text: "Betrag 140" });
    expect(at).toMatchObject({ note: "Betrag 140", received_at: new Date("2026-12-16T10:30").toISOString() });
  });

  it("takes a user id instead of an address, and needs a text for a report", () => {
    expect(complaintInput({ ...base, person: OBJ.toUpperCase() })).toMatchObject({ user_id: OBJ });
    expect(complaintInput({ ...base, kind: "report" })).toBeNull();
    expect(complaintInput({ ...base, kind: "report", text: "Taxi kam nicht" }))
      .toEqual({ action: "report", ride_group_id: RIDE, email: "Lena@Example.org", reason: "Taxi kam nicht" });
    expect(complaintInput({ ...base, ride: " " })).toBeNull();
  });

  it("offers the in-app reasons plus 'other'", () => {
    expect(EMAIL_OBJECTION_REASONS.map((r) => r.code)).toEqual(["amount_wrong", "date_wrong", "not_our_taxi", "detour", "other_taxi", "other"]);
  });
});

describe("AdminEmailComplaints", () => {
  it("records an objection and decides a late one only with a reason", async () => {
    invokeMock.mockImplementation(async (_fn: string, { body }: { body: Record<string, unknown> }) => {
      if (body.action === "list") {
        return {
          data: {
            objections: [{
              id: OBJ, ride_group_id: RIDE, user_id: "u1", reason_code: "amount_wrong", note: "Per E-Mail", created_at: "2026-12-16T10:00:00.000Z",
              rider: { name: "Lena", email: "lena@example.org" },
              ride: { routeName: "Kiel → Hamburg Airport", departure_at: "2026-12-14T05:30:00.000Z", settlement_status: "executing" },
            }],
          },
          error: null,
        };
      }
      return { data: { objection_id: OBJ, phase: "pre_settlement", status: "rejected" }, error: null };
    });
    renderTool();
    expect(await screen.findByText("Kiel → Hamburg Airport")).toBeTruthy();
    expect(screen.getByText("wird ausgeführt")).toBeTruthy();

    const record = screen.getByRole("button", { name: "Einspruch erfassen" }) as HTMLButtonElement;
    expect(record.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Fahrt (ID oder Link)"), { target: { value: RIDE } });
    fireEvent.change(screen.getByLabelText("E-Mail-Adresse oder Nutzer-ID"), { target: { value: "lena@example.org" } });
    expect(record.disabled).toBe(false);
    fireEvent.click(record);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("admin-record-complaint", {
      body: { action: "objection", ride_group_id: RIDE, email: "lena@example.org", reason_code: "amount_wrong" },
    }));

    const reject = screen.getByRole("button", { name: "Ablehnen" }) as HTMLButtonElement;
    expect(reject.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Begründung (geht an den Mitfahrer)"), { target: { value: "Der Beleg passt." } });
    expect(reject.disabled).toBe(false);
    fireEvent.click(reject);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("admin-record-complaint", {
      body: { action: "decide_objection", objection_id: OBJ, outcome: "rejected", note: "Der Beleg passt." },
    }));
  });

  it("an upheld objection sends no_refund only when 'Keine Erstattung nötig' is ticked", async () => {
    invokeMock.mockImplementation(async (_fn: string, { body }: { body: Record<string, unknown> }) => {
      if (body.action === "list") {
        return {
          data: {
            objections: [{
              id: OBJ, ride_group_id: RIDE, user_id: "u1", reason_code: "amount_wrong", note: null, created_at: "2026-12-16T10:00:00.000Z",
              rider: { name: "Lena", email: "lena@example.org" },
              ride: { routeName: "Kiel → Hamburg Airport", departure_at: "2026-12-14T05:30:00.000Z", settlement_status: "executing" },
            }],
          },
          error: null,
        };
      }
      return { data: { objection_id: OBJ, status: "upheld" }, error: null };
    });
    renderTool();
    expect(await screen.findByText("Kiel → Hamburg Airport")).toBeTruthy();
    expect(screen.getByText(/Berechtigt gibt die Auszahlung an den Initiator frei/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Begründung (geht an den Mitfahrer)"), { target: { value: "Stimmt, Betrag war schon richtig." } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Berechtigt" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("admin-record-complaint", {
      body: { action: "decide_objection", objection_id: OBJ, outcome: "upheld", note: "Stimmt, Betrag war schon richtig.", no_refund: true },
    }));
  });

  it("switches to a report, which needs the text", async () => {
    invokeMock.mockResolvedValue({ data: { objections: [] }, error: null });
    renderTool();
    expect(await screen.findByText("Keine offenen Einsprüche nach der Ausführung.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Meldung zur Fahrt" }));
    fireEvent.change(screen.getByLabelText("Fahrt (ID oder Link)"), { target: { value: RIDE } });
    fireEvent.change(screen.getByLabelText("E-Mail-Adresse oder Nutzer-ID"), { target: { value: "lena@example.org" } });
    const record = screen.getByRole("button", { name: "Meldung erfassen" }) as HTMLButtonElement;
    expect(record.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Was ist passiert?"), { target: { value: "Das Taxi kam nicht." } });
    expect(record.disabled).toBe(false);
  });
});
