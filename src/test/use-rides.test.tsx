// useRideDetail / useRideSearch (src/hooks/use-rides.ts): a malformed ride id
// never reaches PostgREST, and requests PostgREST rejects are not retried.
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { fromMock, channelMock } = vi.hoisted(() => ({ fromMock: vi.fn(), channelMock: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: fromMock, channel: channelMock, removeChannel: vi.fn(), rpc: vi.fn() },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: null, loading: false }) }));

const { retryTransient, useRideDetail } = await import("@/hooks/use-rides");

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** A PostgREST builder that ends in maybeSingle() with the given result. */
function builder(result: unknown) {
  const b: Record<string, unknown> = {};
  for (const key of ["select", "eq", "in", "order", "limit"]) b[key] = () => b;
  b.maybeSingle = async () => result;
  return b;
}

describe("useRideDetail", () => {
  afterEach(() => vi.clearAllMocks());

  it("does not query or subscribe for a malformed id", async () => {
    const { result } = renderHook(() => useRideDetail("not-a-uuid"), { wrapper });
    // Settled at once: no spinner while three retries of a 400 run out
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data).toBeUndefined();
    expect(result.current.isError).toBe(false);
    expect(fromMock).not.toHaveBeenCalled();
    expect(channelMock).not.toHaveBeenCalled();
  });

  it("reports a failed request as an error, not as a missing ride", async () => {
    channelMock.mockReturnValue({ on() { return this; }, subscribe() { return this; } });
    fromMock.mockReturnValue(builder({ data: null, error: { code: "42501", message: "permission denied" } }));
    const { result } = renderHook(() => useRideDetail("4c705a5c-1111-4222-8333-444455556666"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
    // 42xxx is not retried
    expect(fromMock).toHaveBeenCalledTimes(1);
  });
});

describe("retryTransient", () => {
  it("retries a dropped connection up to three times", () => {
    const network = { code: "", message: "TypeError: Failed to fetch" };
    expect(retryTransient(0, network)).toBe(true);
    expect(retryTransient(2, network)).toBe(true);
    expect(retryTransient(3, network)).toBe(false);
    expect(retryTransient(0, new Error("boom"))).toBe(true);
  });

  it("does not retry what PostgREST rejects as invalid", () => {
    expect(retryTransient(0, { code: "22P02", message: "invalid input syntax for type uuid" })).toBe(false);
    expect(retryTransient(0, { code: "42501", message: "permission denied" })).toBe(false);
  });
});
