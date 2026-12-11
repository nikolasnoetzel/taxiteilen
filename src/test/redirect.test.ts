import { afterEach, describe, expect, it, vi } from "vitest";
import { safeInternalPath } from "@/lib/redirect";

// api.ts creates the Supabase client on import; replace it with a stub.
const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: invokeMock } } }));

describe("safeInternalPath", () => {
  // react-router's useSearchParams hands out decoded values, so an attacker's
  // ?next=/%5Cevil.com arrives here as "/\evil.com".
  const attacks: [string, string | null | undefined][] = [
    ["protocol-relative", "//evil.com"],
    ["backslash", "/\\evil.com"],
    ["double backslash", "\\\\evil.com"],
    ["%5C after decoding", decodeURIComponent("/%5Cevil.com")],
    ["tab", "/\t/evil"],
    ["newline", "/\n/evil.com"],
    ["carriage return", "/\r/evil.com"],
    ["NUL", "/\u0000/evil.com"],
    ["DEL", "/\u007f/evil.com"],
    ["dot segment collapsing to //", "/.//evil.com"],
    ["dot-dot segment collapsing to //", "/..//evil.com"],
    ["encoded dot segments collapsing to //", "/%2e/%2e//evil.com"],
    ["absolute https URL", "https://evil.com"],
    ["javascript: URL", "javascript:alert(1)"],
    ["leading space", " /x"],
    ["relative path", "fahrt/abc"],
    ["empty string", ""],
    ["null", null],
    ["undefined", undefined],
  ];

  it.each(attacks)("rejects %s", (_name, raw) => {
    expect(safeInternalPath(raw)).toBe("/");
    expect(safeInternalPath(raw, "/dashboard")).toBe("/dashboard");
    expect(safeInternalPath(raw, null)).toBeNull();
  });

  it.each([
    ["/fahrt/abc", "/fahrt/abc"],
    ["/fahrt/abc?x=1#y", "/fahrt/abc?x=1#y"],
    ["/dashboard", "/dashboard"],
    ["/fahrt-erstellen?route=r1&richtung=to_hub&datum=2026-12-20", "/fahrt-erstellen?route=r1&richtung=to_hub&datum=2026-12-20"],
    // Still-encoded backslash stays a harmless path segment on this site
    ["/%5Cevil.com", "/%5Cevil.com"],
    // Dot segments are resolved the way the browser would
    ["/fahrt/../dashboard", "/dashboard"],
  ])("keeps the same-site path %s", (raw, expected) => {
    expect(safeInternalPath(raw)).toBe(expected);
    expect(safeInternalPath(raw, null)).toBe(expected);
  });

  it("never returns a value that resolves to another origin", () => {
    for (const [, raw] of attacks) {
      const out = safeInternalPath(raw, null);
      if (out !== null) {
        expect(new URL(out, window.location.origin).origin).toBe(window.location.origin);
      }
    }
  });
});

describe("rememberOnboardingReturn", () => {
  afterEach(() => sessionStorage.clear());

  it("stores same-site paths", async () => {
    const { rememberOnboardingReturn, ONBOARDING_NEXT_KEY } = await import("@/lib/api");
    rememberOnboardingReturn("/fahrt-erstellen?route=r1&richtung=from_hub");
    expect(sessionStorage.getItem(ONBOARDING_NEXT_KEY)).toBe("/fahrt-erstellen?route=r1&richtung=from_hub");
  });

  it("drops an unsafe path instead of storing it", async () => {
    const { rememberOnboardingReturn, ONBOARDING_NEXT_KEY } = await import("@/lib/api");
    rememberOnboardingReturn("/dashboard");
    rememberOnboardingReturn("/\\evil.com");
    expect(sessionStorage.getItem(ONBOARDING_NEXT_KEY)).toBeNull();
  });
});

describe("api error messages", () => {
  const httpError = (body: string, status = 400) =>
    Object.assign(new Error("Edge Function returned a non-2xx status code"), {
      name: "FunctionsHttpError",
      context: new Response(body, { status }),
    });

  afterEach(() => invokeMock.mockReset());

  it("translates a known backend code", async () => {
    const { api } = await import("@/lib/api");
    invokeMock.mockResolvedValue({
      data: null,
      error: httpError(JSON.stringify({ error: "rate_limited", message: "raw" }), 429),
    });
    await expect(api.recoverPassword("a@b.de")).rejects.toThrow(/Zu viele Versuche/);
  });

  it("shows the server's wait time for email_rate_limited and keeps code and status", async () => {
    const { api, ApiRequestError } = await import("@/lib/api");
    // claimAddressSlot: the hourly cap must not read as "wait a minute"
    const hourly = "An diese Adresse haben wir in der letzten Stunde schon mehrere E-Mails geschickt. Bitte versuch es später noch einmal.";
    invokeMock.mockResolvedValue({
      data: null,
      error: httpError(JSON.stringify({ error: "email_rate_limited", message: hourly }), 429),
    });
    const err = await api.recoverPassword("a@b.de").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ message: hourly, code: "email_rate_limited", status: 429 });
    // Without a text of its own the frontend text stands in
    invokeMock.mockResolvedValue({
      data: null,
      error: httpError(JSON.stringify({ error: "email_rate_limited", message: "email_rate_limited" }), 429),
    });
    await expect(api.recoverPassword("a@b.de")).rejects.toThrow(/gerade erst eine E-Mail geschickt/);
  });

  it("uses the server message for an unknown code", async () => {
    const { api } = await import("@/lib/api");
    invokeMock.mockResolvedValue({
      data: null,
      error: httpError(JSON.stringify({ error: "brand_new_code", message: "Neue Meldung." })),
    });
    await expect(api.recoverPassword("a@b.de")).rejects.toThrow("Neue Meldung.");
  });

  it("never shows a raw code that the server sent as message", async () => {
    const { api } = await import("@/lib/api");
    invokeMock.mockResolvedValue({
      data: null,
      error: httpError(JSON.stringify({ error: "brand_new_code", message: "brand_new_code" }), 409),
    });
    await expect(api.recoverPassword("a@b.de")).rejects.toThrow("Etwas ist schiefgelaufen. Bitte versuche es erneut.");
    invokeMock.mockResolvedValue({ data: { error: "other_new_code", message: "other_new_code" }, error: null });
    await expect(api.recoverPassword("a@b.de")).rejects.toThrow("Etwas ist schiefgelaufen. Bitte versuche es erneut.");
  });

  it("falls back to a calm message for a non-JSON error page", async () => {
    const { api } = await import("@/lib/api");
    invokeMock.mockResolvedValue({ data: null, error: httpError("<html>Bad Gateway</html>", 502) });
    await expect(api.recoverPassword("a@b.de")).rejects.toThrow("Etwas ist schiefgelaufen. Bitte versuche es erneut.");
  });

  it("reports a missing connection instead of an internal error text", async () => {
    const { api } = await import("@/lib/api");
    invokeMock.mockResolvedValue({
      data: null,
      error: Object.assign(new Error("Failed to send a request to the Edge Function"), {
        name: "FunctionsFetchError",
        context: new TypeError("Load failed"),
      }),
    });
    await expect(api.recoverPassword("a@b.de")).rejects.toThrow(/Keine Verbindung/);
  });
});
