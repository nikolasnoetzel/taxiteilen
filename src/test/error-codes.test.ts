import { afterEach, describe, expect, it, vi } from "vitest";

// api.ts creates the Supabase client on import; replace it with a stub.
const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: invokeMock } } }));

// Every edge function source as plain text — nothing of it runs here.
const sources = import.meta.glob("/supabase/functions/**/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const GENERIC = "Etwas ist schiefgelaufen. Bitte versuche es erneut.";

/** Every error code an edge function can answer with. */
function backendErrorCodes(): string[] {
  const codes = new Set<string>();
  for (const text of Object.values(sources)) {
    for (const match of text.matchAll(/ApiError\(\s*"([a-z_]+)"/g)) codes.add(match[1]);
  }
  // join-ride turns reserve_membership's error text into a code (ApiError(code)).
  const joinRide = sources["/supabase/functions/join-ride/index.ts"] ?? "";
  const reserveCodes = /\.match\(\s*\/([a-z_|]+)\//.exec(joinRide)?.[1];
  for (const code of reserveCodes?.split("|") ?? []) codes.add(code);
  if (joinRide.includes('?? "reserve_failed"')) codes.add("reserve_failed");
  codes.delete("internal"); // the generic text on purpose
  return [...codes].sort();
}

async function messageFor(code: string, serverMessage = code): Promise<string> {
  const { api } = await import("@/lib/api");
  invokeMock.mockResolvedValue({ data: { error: code, message: serverMessage }, error: null });
  try {
    await api.recoverPassword("a@b.de");
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error(`no error thrown for ${code}`);
}

describe("backend error codes in the frontend", () => {
  afterEach(() => invokeMock.mockReset());

  it("finds the codes of all functions", () => {
    const codes = backendErrorCodes();
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    // Spot checks across groups, so a broken scan cannot pass silently
    for (const code of ["rider_booking_changed", "chargeback_not_lost", "transfer_exists_check_by_hand", "not_enough_seats", "reserve_failed"]) {
      expect(codes).toContain(code);
    }
  });

  it("has a German text for every code, also when the function sends none", async () => {
    const missing: string[] = [];
    for (const code of backendErrorCodes()) {
      // ApiError(code) without a text sends the code itself as message
      if ((await messageFor(code)) === GENERIC) missing.push(code);
    }
    expect(missing).toEqual([]);
  });

  it("shows the admin's case-specific server text first, the frontend text otherwise", async () => {
    const serverText = "Stripe führt die Rückbuchung noch als „needs_response“.";
    expect(await messageFor("chargeback_not_lost", serverText)).toBe(serverText);
    expect(await messageFor("rider_booking_changed", "anything")).toMatch(/Buchung dieses Mitfahrers/);
  });
});
