import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { EmailOtpType } from "@supabase/supabase-js";
import { Mail } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  isCompleteOtp,
  isRateLimitError,
  normalizeOtpInput,
  otpErrorMessage,
  RESEND_COOLDOWN_SECONDS,
  secondsLeft,
  verifyEmailCode,
  type OtpFailure,
  type VerifyFn,
} from "@/lib/otp";

const defaultVerify: VerifyFn = (params) => supabase.auth.verifyOtp(params);

interface CodeEntryProps {
  /** The address the mail went to (the code is bound to it). */
  email: string;
  /** verifyOtp types, tried in this order (SIGNUP_CODE_TYPES / RECOVERY_CODE_TYPES). */
  types: readonly EmailOtpType[];
  /** What was sent. The caller words it so it does not reveal whether an account exists. */
  intro: ReactNode;
  /** Shown after "Code erneut senden" worked; same wording rule as `intro`. */
  resentNotice: string;
  /** When the mail this screen follows was requested (ms), null when none was sent from here. */
  sentAt: number | null;
  /** Requests a new mail. Throws an Error with a German message (ApiRequestError: 429 → isRateLimitError). */
  onResend: () => Promise<void>;
  /** The code was accepted as `type`; the session exists now. The caller navigates on. */
  onVerified: (type: EmailOtpType) => void;
  /**
   * A check starts (true) or failed (false). A session that appears while it
   * runs comes from this screen; one that appears otherwise was started
   * elsewhere (e.g. the mail link opened in another tab).
   */
  onVerifying?: (busy: boolean) => void;
  /** Shown under a "wrong or no longer valid" error: the way out that fits the flow. */
  invalidHint?: ReactNode;
  /** Injected in tests; defaults to supabase.auth.verifyOtp. */
  verify?: VerifyFn;
}

/**
 * Enter the one-time code from an account e-mail, so the whole flow stays in
 * the app (the iOS home-screen web app does not share storage with Safari,
 * where links from Mail open). The links in the mails keep working too.
 */
const CodeEntry = ({
  email,
  types,
  intro,
  resentNotice,
  sentAt,
  onResend,
  onVerified,
  onVerifying,
  invalidHint,
  verify = defaultVerify,
}: CodeEntryProps) => {
  const inputId = useId();
  const errorId = useId();
  const [code, setCode] = useState("");
  const [error, setError] = useState<{ text: string; reason: OtpFailure } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const inFlight = useRef(false);

  const [lastSentAt, setLastSentAt] = useState<number | null>(sentAt);
  const [cooldownUntil, setCooldownUntil] = useState(() => (sentAt === null ? 0 : sentAt + RESEND_COOLDOWN_SECONDS * 1000));
  const [now, setNow] = useState(() => Date.now());
  const [resending, setResending] = useState(false);
  const [resendFeedback, setResendFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const left = secondsLeft(cooldownUntil, now);
  const coolingDown = left > 0;
  useEffect(() => {
    if (!coolingDown) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [coolingDown]);

  const startCooldown = () => {
    const t = Date.now();
    setCooldownUntil(t + RESEND_COOLDOWN_SECONDS * 1000);
    setNow(t);
  };

  const submit = async (value: string) => {
    if (inFlight.current) return;
    const token = normalizeOtpInput(value);
    if (!isCompleteOtp(token)) {
      setError({ text: otpErrorMessage("incomplete"), reason: "incomplete" });
      return;
    }
    inFlight.current = true;
    setVerifying(true);
    onVerifying?.(true);
    setError(null);
    setResendFeedback(null);
    const result = await verifyEmailCode(verify, email, token, types);
    // `=== true` rather than truthiness: without strictNullChecks (tsconfig.app.json)
    // only an equality check narrows the union, so `result.reason` below type-checks.
    if (result.ok === true) {
      // Stays "verifying" while the caller moves on to the next page
      onVerified(result.type);
      return;
    }
    inFlight.current = false;
    setVerifying(false);
    onVerifying?.(false);
    const age = lastSentAt === null ? null : (Date.now() - lastSentAt) / 1000;
    setError({ text: otpErrorMessage(result.reason, age), reason: result.reason });
  };

  const handleChange = (raw: string) => {
    const next = normalizeOtpInput(raw);
    setCode(next);
    setError(null);
    // Filled in one go (iOS "Aus Mail" AutoFill, keyboard suggestion): submit
    // right away. Typed digit by digit: the button, because the code length is
    // a server setting (6–10) and a premature try would cost an attempt.
    if (isCompleteOtp(next) && next.length - code.length > 1) void submit(next);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    // The digits of the whole clipboard, also "Dein Code: 123 456"
    const pasted = normalizeOtpInput(e.clipboardData.getData("text"));
    // No digits (a word, a URL): the browser pastes as usual and handleChange
    // keeps only the digits, so what was typed stays
    if (!pasted) return;
    e.preventDefault();
    setError(null);
    if (isCompleteOtp(pasted)) {
      // A whole code replaces the field and is checked right away
      setCode(pasted);
      void submit(pasted);
      return;
    }
    // Part of a code goes where the caret or selection is, as if typed; the
    // button checks it (the code length is a server setting, see handleChange)
    const { selectionStart, selectionEnd } = e.currentTarget;
    const start = selectionStart ?? code.length;
    const end = selectionEnd ?? start;
    setCode(normalizeOtpInput(code.slice(0, start) + pasted + code.slice(end)));
  };

  const resend = async () => {
    if (coolingDown || resending) return;
    setResending(true);
    setResendFeedback(null);
    try {
      await onResend();
      setLastSentAt(Date.now());
      startCooldown();
      setCode("");
      setError(null);
      setResendFeedback({ ok: true, text: resentNotice });
    } catch (err) {
      // 429: the server's address slot is still taken (or the hourly cap is
      // reached) — say so and wait again instead of pretending it was sent
      if (isRateLimitError(err)) startCooldown();
      setResendFeedback({ ok: false, text: err instanceof Error ? err.message : otpErrorMessage("unknown") });
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="mt-8 rounded-2xl border border-border/70 bg-card p-5 shadow-lift sm:p-6">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent">
        <Mail className="h-5 w-5 text-accent-foreground" />
      </div>
      <div className="mt-4 leading-relaxed [overflow-wrap:anywhere]">{intro}</div>

      <form
        noValidate
        className="mt-6 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(code);
        }}
      >
        <Label htmlFor={inputId}>Code aus der E-Mail</Label>
        <Input
          id={inputId}
          name="code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          autoFocus
          placeholder="000000"
          value={code}
          onChange={(e) => handleChange(e.target.value)}
          onPaste={handlePaste}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          // 24px: far above the 16px below which iOS zooms into a focused field
          className="h-14 text-center text-2xl font-semibold tabular-nums tracking-[0.25em] placeholder:text-muted-foreground/40 md:h-14 md:text-2xl"
        />
        {error && (
          <p id={errorId} role="alert" className="text-sm leading-snug text-destructive">
            {error.text}
          </p>
        )}
        {error?.reason === "invalid" && invalidHint && (
          <div className="text-sm leading-snug text-muted-foreground">{invalidHint}</div>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={verifying || !isCompleteOtp(code)}>
          {verifying ? "Wird geprüft …" : "Code bestätigen"}
        </Button>
      </form>

      <div className="mt-6 border-t border-border/70 pt-4 text-center text-sm text-muted-foreground">
        <p>Keine E-Mail da? Schau auch im Spam-Ordner nach.</p>
        <button
          type="button"
          onClick={resend}
          disabled={coolingDown || resending}
          className="mt-1 inline-flex min-h-11 items-center justify-center px-3 font-semibold text-foreground underline underline-offset-4 disabled:cursor-default disabled:font-medium disabled:text-muted-foreground disabled:no-underline"
        >
          {resending ? "Wird gesendet …" : coolingDown ? `Code erneut senden (in ${left} s)` : "Code erneut senden"}
        </button>
        {resendFeedback && (
          <p role={resendFeedback.ok ? "status" : "alert"} className={resendFeedback.ok ? "mt-1 text-foreground" : "mt-1 text-destructive"}>
            {resendFeedback.text}
          </p>
        )}
      </div>
    </div>
  );
};

export default CodeEntry;
