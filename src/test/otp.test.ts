import { describe, expect, it, vi } from "vitest";
import {
  classifyOtpError,
  isCompleteOtp,
  isRateLimitError,
  normalizeOtpInput,
  OTP_TTL_HINT_SECONDS,
  otpErrorMessage,
  RECOVERY_CODE_TYPES,
  resetPasswordPath,
  secondsLeft,
  SIGNUP_CODE_TYPES,
  verifyEmailCode,
  type OtpErrorLike,
  type VerifyFn,
} from "@/lib/otp";

// GoTrue's answer for a wrong, used or expired code (and for an unknown address)
const OTP_EXPIRED: OtpErrorLike = { name: "AuthApiError", status: 403, code: "otp_expired" };
const RATE_LIMITED: OtpErrorLike = { name: "AuthApiError", status: 429, code: "over_request_rate_limit" };
const OFFLINE: OtpErrorLike = { name: "AuthRetryableFetchError", status: 0 };

/** verify() that accepts `code` only for `acceptAs`, like GoTrue's per-type token columns. */
function fakeVerify(acceptAs: string | null, code = "123456", failWith: OtpErrorLike = OTP_EXPIRED) {
  return vi.fn<VerifyFn>(async ({ token, type }) => ({ error: token === code && type === acceptAs ? null : failWith }));
}

describe("normalizeOtpInput", () => {
  it.each([
    ["123456", "123456"],
    ["123 456", "123456"],
    [" 123 456 ", "123456"],
    ["123-456", "123456"],
    ["123 456", "123456"], // no-break space from a mail client
    ["123 456", "123456"], // thin space
    ["１２３４５６", "123456"], // full-width digits
    ["Dein Code: 123456", "123456"],
    ["Dein Code: 123 456\n", "123456"],
    ["123456 ist dein Bestätigungscode für TaxiTeilen", "123456"],
    ["12345678", "12345678"], // longer project setting
    ["1234567890", "1234567890"],
    ["12345678901234", "1234567890"], // capped
    ["12a34", "1234"], // typing: digits only
    ["", ""],
    ["abc", ""],
  ])("%j → %j", (raw, expected) => {
    expect(normalizeOtpInput(raw)).toBe(expected);
  });

  it("keeps a code apart from a time in the same text", () => {
    expect(normalizeOtpInput("Um 12 Uhr: 654321")).toBe("654321");
  });
});

describe("isCompleteOtp", () => {
  it.each([
    ["123456", true],
    ["1234567890", true],
    ["12345", false],
    ["12345678901", false],
    ["12345a", false],
    ["", false],
  ])("%j → %s", (code, expected) => {
    expect(isCompleteOtp(code)).toBe(expected);
  });
});

describe("classifyOtpError", () => {
  it("treats wrong/expired codes and malformed requests as invalid", () => {
    expect(classifyOtpError(OTP_EXPIRED)).toBe("invalid");
    expect(classifyOtpError({ status: 403 })).toBe("invalid");
    expect(classifyOtpError({ status: 422, code: "validation_failed" })).toBe("invalid");
    expect(classifyOtpError({ status: 403, code: "user_banned" })).toBe("invalid");
  });

  it("recognises rate limits, missing connections and the rest", () => {
    expect(classifyOtpError(RATE_LIMITED)).toBe("rate_limited");
    expect(classifyOtpError({ status: 429 })).toBe("rate_limited");
    expect(classifyOtpError(OFFLINE)).toBe("network");
    expect(classifyOtpError({ name: "AuthRetryableFetchError", status: 503 })).toBe("unknown");
    expect(classifyOtpError({ status: 500, code: "unexpected_failure" })).toBe("unknown");
    expect(classifyOtpError(null)).toBe("unknown");
  });
});

describe("verifyEmailCode", () => {
  it("never uses type 'email' (it would accept a recovery code as a plain sign-in)", () => {
    expect(SIGNUP_CODE_TYPES).toEqual(["signup", "recovery"]);
    expect(RECOVERY_CODE_TYPES).toEqual(["recovery"]);
  });

  it("accepts a signup code with the first try", async () => {
    const verify = fakeVerify("signup");
    expect(await verifyEmailCode(verify, "Anna@Example.de ", "123 456", SIGNUP_CODE_TYPES)).toEqual({ ok: true, type: "signup" });
    expect(verify).toHaveBeenCalledTimes(1);
    // GoTrue hashes the lower-cased address with the bare code
    expect(verify).toHaveBeenCalledWith({ email: "anna@example.de", token: "123456", type: "signup" });
  });

  it("falls back to recovery when the signup check says invalid (account exists / set password)", async () => {
    const verify = fakeVerify("recovery");
    expect(await verifyEmailCode(verify, "a@b.de", "123456", SIGNUP_CODE_TYPES)).toEqual({ ok: true, type: "recovery" });
    expect(verify.mock.calls.map(([p]) => p.type)).toEqual(["signup", "recovery"]);
  });

  it("reports invalid when no type accepts the code", async () => {
    const verify = fakeVerify("signup", "999999");
    expect(await verifyEmailCode(verify, "a@b.de", "123456", SIGNUP_CODE_TYPES)).toEqual({ ok: false, reason: "invalid" });
    expect(verify).toHaveBeenCalledTimes(2);
  });

  it("does not try the next type after a rate limit or a network failure", async () => {
    for (const [failure, reason] of [[RATE_LIMITED, "rate_limited"], [OFFLINE, "network"]] as const) {
      const verify = fakeVerify(null, "123456", failure);
      expect(await verifyEmailCode(verify, "a@b.de", "123456", SIGNUP_CODE_TYPES)).toEqual({ ok: false, reason });
      expect(verify).toHaveBeenCalledTimes(1);
    }
  });

  it("checks a recovery-only flow once", async () => {
    const verify = fakeVerify("signup");
    expect(await verifyEmailCode(verify, "a@b.de", "123456", RECOVERY_CODE_TYPES)).toEqual({ ok: false, reason: "invalid" });
    expect(verify.mock.calls.map(([p]) => p.type)).toEqual(["recovery"]);
  });

  it("sends nothing for an incomplete code", async () => {
    const verify = fakeVerify("signup");
    expect(await verifyEmailCode(verify, "a@b.de", "12345", SIGNUP_CODE_TYPES)).toEqual({ ok: false, reason: "incomplete" });
    expect(verify).not.toHaveBeenCalled();
  });

  it("maps a thrown error instead of rejecting", async () => {
    const verify = vi.fn<VerifyFn>().mockRejectedValue(Object.assign(new Error("boom"), { name: "AuthRetryableFetchError", status: 0 }));
    expect(await verifyEmailCode(verify, "a@b.de", "123456", SIGNUP_CODE_TYPES)).toEqual({ ok: false, reason: "network" });
  });
});

describe("otpErrorMessage", () => {
  it("says 'wrong or expired' while the mail is young, 'expired' once it is past the validity", () => {
    expect(otpErrorMessage("invalid", 30)).toMatch(/stimmt nicht oder gilt nicht mehr/);
    expect(otpErrorMessage("invalid", null)).toMatch(/stimmt nicht oder gilt nicht mehr/);
    expect(otpErrorMessage("invalid", OTP_TTL_HINT_SECONDS + 1)).toMatch(/abgelaufen/);
  });

  it("has a German text for every failure", () => {
    expect(otpErrorMessage("incomplete")).toMatch(/6 Ziffern/);
    expect(otpErrorMessage("rate_limited")).toMatch(/Zu viele Versuche/);
    expect(otpErrorMessage("network")).toMatch(/Keine Verbindung/);
    expect(otpErrorMessage("unknown")).toMatch(/nicht geklappt/);
  });
});

describe("resend helpers", () => {
  it("secondsLeft rounds up and never goes negative", () => {
    expect(secondsLeft(60_000, 0)).toBe(60);
    expect(secondsLeft(60_000, 59_001)).toBe(1);
    expect(secondsLeft(60_000, 60_000)).toBe(0);
    expect(secondsLeft(60_000, 90_000)).toBe(0);
  });

  it("isRateLimitError spots 429s from our functions and from Supabase Auth", () => {
    expect(isRateLimitError({ status: 429 })).toBe(true);
    expect(isRateLimitError({ code: "email_rate_limited" })).toBe(true);
    expect(isRateLimitError({ code: "rate_limited" })).toBe(true);
    expect(isRateLimitError(new Error("x"))).toBe(false);
    expect(isRateLimitError(null)).toBe(false);
  });
});

describe("resetPasswordPath", () => {
  it("keeps a same-site next target", () => {
    expect(resetPasswordPath("/fahrt/abc?x=1")).toBe("/reset-password?next=%2Ffahrt%2Fabc%3Fx%3D1");
    expect(resetPasswordPath("/dashboard")).toBe("/reset-password?next=%2Fdashboard");
  });

  it.each([null, undefined, "", "//evil.com", "/\\evil.com", "https://evil.com", "/.//evil.com"])("drops %j", (next) => {
    expect(resetPasswordPath(next)).toBe("/reset-password");
  });
});
