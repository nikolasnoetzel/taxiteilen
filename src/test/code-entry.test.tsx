import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OtpErrorLike, VerifyFn } from "@/lib/otp";
import { SIGNUP_CODE_TYPES } from "@/lib/otp";

// CodeEntry's default verify uses the Supabase client, which needs env vars
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { verifyOtp: vi.fn() } } }));

const { default: CodeEntry } = await import("@/components/CodeEntry");

const OTP_EXPIRED: OtpErrorLike = { name: "AuthApiError", status: 403, code: "otp_expired" };

function setup(overrides: Partial<React.ComponentProps<typeof CodeEntry>> = {}) {
  const props = {
    email: "anna@example.de",
    types: SIGNUP_CODE_TYPES,
    intro: <p>Wir haben dir eine E-Mail geschickt.</p>,
    resentNotice: "Neue E-Mail ist unterwegs.",
    sentAt: Date.now(),
    onResend: vi.fn().mockResolvedValue(undefined),
    onVerified: vi.fn(),
    verify: vi.fn<VerifyFn>().mockResolvedValue({ error: OTP_EXPIRED }),
    ...overrides,
  };
  render(<CodeEntry {...props} />);
  return { props, input: screen.getByLabelText("Code aus der E-Mail") as HTMLInputElement };
}

/** Let the pending verify/resend promises settle and React re-render. */
const settle = () => act(async () => {});

describe("CodeEntry", () => {
  afterEach(() => vi.useRealTimers());

  it("is a numeric one-time-code field iOS can fill from Mail, with a 16px+ font", () => {
    const { input } = setup();
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(input).toHaveAttribute("autocomplete", "one-time-code");
    expect(input).not.toHaveAttribute("maxlength"); // would cut "Dein Code: 123456" on paste
    expect(input.className).toMatch(/text-2xl/);
    expect(input.className).toMatch(/md:text-2xl/);
  });

  it("submits a pasted code right away and falls back from signup to recovery", async () => {
    const verify = vi.fn<VerifyFn>(async ({ type }) => ({ error: type === "recovery" ? null : OTP_EXPIRED }));
    const { props, input } = setup({ verify });
    fireEvent.paste(input, { clipboardData: { getData: () => "Dein Code: 123 456" } });
    await settle();
    expect(input.value).toBe("123456");
    expect(verify.mock.calls.map(([p]) => p.type)).toEqual(["signup", "recovery"]);
    expect(props.onVerified).toHaveBeenCalledWith("recovery");
  });

  it("waits for the button while digits are typed one by one", async () => {
    const { props, input } = setup();
    for (const value of ["1", "12", "123", "1234", "12345", "123456"]) fireEvent.change(input, { target: { value } });
    expect(props.verify).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Code bestätigen" }));
    await settle();
    expect(props.verify).toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Dieser Code stimmt nicht oder gilt nicht mehr");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(props.onVerified).not.toHaveBeenCalled();
  });

  it("auto-submits a code filled in at once (AutoFill)", async () => {
    const { props, input } = setup({ verify: vi.fn<VerifyFn>().mockResolvedValue({ error: null }) });
    fireEvent.change(input, { target: { value: "654321" } });
    await settle();
    expect(props.onVerified).toHaveBeenCalledWith("signup");
  });

  it("explains too many attempts", async () => {
    const { input } = setup({ verify: vi.fn<VerifyFn>().mockResolvedValue({ error: { status: 429, code: "over_request_rate_limit" } }) });
    fireEvent.change(input, { target: { value: "654321" } });
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Zu viele Versuche");
  });

  it("blocks resend for the server's 60 s slot, then resends and restarts the wait", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const { props } = setup({ sentAt: Date.now() });
    const button = () => screen.getByRole("button", { name: /Code erneut senden/ });
    expect(button()).toBeDisabled();
    expect(button()).toHaveTextContent("(in 60 s)");
    act(() => {
      vi.advanceTimersByTime(59_000);
    });
    expect(button()).toHaveTextContent("(in 1 s)");
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(button()).toBeEnabled();
    fireEvent.click(button());
    await settle();
    expect(props.onResend).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("Neue E-Mail ist unterwegs.");
    expect(button()).toBeDisabled();
  });

  it("keeps typed digits when the clipboard holds no digits", () => {
    const { props, input } = setup();
    fireEvent.change(input, { target: { value: "4829" } });
    // Not prevented: the browser pastes, handleChange keeps only the digits
    expect(fireEvent.paste(input, { clipboardData: { getData: () => "https://example.com/hallo" } })).toBe(true);
    expect(input.value).toBe("4829");
    expect(props.verify).not.toHaveBeenCalled();
  });

  it("puts part of a code where the caret is, and leaves the check to the button", async () => {
    const { props, input } = setup();
    fireEvent.change(input, { target: { value: "4813" } });
    input.setSelectionRange(2, 2);
    expect(fireEvent.paste(input, { clipboardData: { getData: () => "29" } })).toBe(false);
    expect(input.value).toBe("482913");
    await settle();
    expect(props.verify).not.toHaveBeenCalled();
    // A selection is replaced
    input.setSelectionRange(0, 3);
    fireEvent.paste(input, { clipboardData: { getData: () => "7" } });
    expect(input.value).toBe("7913");
  });

  it("replaces a half-typed field with a whole pasted code and checks it", async () => {
    const { props, input } = setup();
    fireEvent.change(input, { target: { value: "48" } });
    input.setSelectionRange(2, 2);
    fireEvent.paste(input, { clipboardData: { getData: () => "Dein Code: 482913" } });
    expect(input.value).toBe("482913");
    await settle();
    expect(props.verify).toHaveBeenCalledWith(expect.objectContaining({ token: "482913" }));
  });

  it("offers the flow's way out only after a wrong or used code", async () => {
    const hint = <button type="button">Mit Passwort anmelden</button>;
    const { input } = setup({ invalidHint: hint });
    expect(screen.queryByRole("button", { name: "Mit Passwort anmelden" })).toBeNull();
    fireEvent.change(input, { target: { value: "654321" } });
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Dieser Code stimmt nicht oder gilt nicht mehr");
    expect(screen.getByRole("button", { name: "Mit Passwort anmelden" })).toBeInTheDocument();
    // Typing again clears error and hint
    fireEvent.change(input, { target: { value: "65432" } });
    expect(screen.queryByRole("button", { name: "Mit Passwort anmelden" })).toBeNull();
  });

  it("does not offer it for a rate limit", async () => {
    const { input } = setup({
      invalidHint: <button type="button">Mit Passwort anmelden</button>,
      verify: vi.fn<VerifyFn>().mockResolvedValue({ error: { status: 429, code: "over_request_rate_limit" } }),
    });
    fireEvent.change(input, { target: { value: "654321" } });
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Zu viele Versuche");
    expect(screen.queryByRole("button", { name: "Mit Passwort anmelden" })).toBeNull();
  });

  it("tells the caller while its own check runs", async () => {
    const onVerifying = vi.fn();
    const { input } = setup({ onVerifying });
    fireEvent.change(input, { target: { value: "654321" } });
    expect(onVerifying.mock.calls).toEqual([[true]]);
    await settle();
    expect(onVerifying.mock.calls).toEqual([[true], [false]]);
  });

  it("stays busy after a good code while the caller navigates on", async () => {
    const onVerifying = vi.fn();
    const { props, input } = setup({ onVerifying, verify: vi.fn<VerifyFn>().mockResolvedValue({ error: null }) });
    fireEvent.change(input, { target: { value: "654321" } });
    await settle();
    expect(onVerifying.mock.calls).toEqual([[true]]);
    expect(props.onVerified).toHaveBeenCalledWith("signup");
  });

  it("shows the server's 429 text honestly and waits again", async () => {
    const tooSoon = Object.assign(new Error("An diese Adresse haben wir gerade erst eine E-Mail geschickt."), {
      code: "email_rate_limited",
      status: 429,
    });
    const { props } = setup({ sentAt: null, onResend: vi.fn().mockRejectedValue(tooSoon) });
    const button = screen.getByRole("button", { name: /Code erneut senden/ });
    expect(button).toBeEnabled(); // nothing was sent from this screen yet
    fireEvent.click(button);
    await settle();
    expect(props.onResend).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("gerade erst eine E-Mail geschickt");
    expect(screen.getByRole("button", { name: /Code erneut senden/ })).toBeDisabled();
  });
});
