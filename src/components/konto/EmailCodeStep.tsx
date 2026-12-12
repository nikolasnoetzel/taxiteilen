import { useEffect, useId, useRef, useState } from "react";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EMAIL_CHANGE_CODE_LENGTH, EMAIL_CHANGE_CODE_TTL_MINUTES, normalizeEmailChangeCode } from "@/lib/account";
import { emailCodeDigits } from "@/lib/konto";
import { isRateLimitError, RESEND_COOLDOWN_SECONDS, secondsLeft } from "@/lib/otp";

interface EmailCodeStepProps {
  /** The NEW address the code went to. */
  email: string;
  /** When that mail was requested (ms). */
  sentAt: number;
  /** Checks the code (account-email "confirm"); throws an Error with a German message. */
  onConfirm: (code: string) => Promise<void>;
  /** Requests a new code to the same address; throws like onConfirm (429 → isRateLimitError). */
  onResend: () => Promise<void>;
  onCancel: () => void;
}

/**
 * Step 2 of the e-mail change: the 8-digit code from the mail to the new
 * address. Works like CodeEntry on /auth (one-time-code autofill, a pasted
 * code is checked at once, resend with the same cooldown), but checks the code
 * with our own function instead of Supabase Auth.
 */
export function EmailCodeStep({ email, sentAt, onConfirm, onResend, onCancel }: EmailCodeStepProps) {
  const inputId = useId();
  const errorId = useId();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const inFlight = useRef(false);

  const [cooldownUntil, setCooldownUntil] = useState(sentAt + RESEND_COOLDOWN_SECONDS * 1000);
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

  const submit = async (value: string) => {
    if (inFlight.current) return;
    const normalized = normalizeEmailChangeCode(value);
    if (!normalized) {
      setError(`Bitte gib alle ${EMAIL_CHANGE_CODE_LENGTH} Ziffern aus der E-Mail ein.`);
      return;
    }
    inFlight.current = true;
    setChecking(true);
    setError(null);
    setResendFeedback(null);
    try {
      await onConfirm(normalized);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Das hat gerade nicht geklappt. Bitte versuch es noch einmal.");
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  };

  const handleChange = (raw: string) => {
    const next = emailCodeDigits(raw);
    setCode(next);
    setError(null);
    // Filled in one go (iOS "Aus Mail" AutoFill): check right away
    if (next.length === EMAIL_CHANGE_CODE_LENGTH && next.length - code.length > 1) void submit(next);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = emailCodeDigits(e.clipboardData.getData("text"));
    if (!pasted) return;
    e.preventDefault();
    setError(null);
    setCode(pasted);
    if (pasted.length === EMAIL_CHANGE_CODE_LENGTH) void submit(pasted);
  };

  const resend = async () => {
    if (coolingDown || resending) return;
    setResending(true);
    setResendFeedback(null);
    try {
      await onResend();
      const t = Date.now();
      setCooldownUntil(t + RESEND_COOLDOWN_SECONDS * 1000);
      setNow(t);
      setCode("");
      setError(null);
      setResendFeedback({ ok: true, text: "Neuer Code ist unterwegs. Es gilt nur der Code aus der neuesten E-Mail." });
    } catch (err) {
      if (isRateLimitError(err)) {
        const t = Date.now();
        setCooldownUntil(t + RESEND_COOLDOWN_SECONDS * 1000);
        setNow(t);
      }
      setResendFeedback({ ok: false, text: err instanceof Error ? err.message : "Das hat gerade nicht geklappt." });
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="mt-4 rounded-xl bg-secondary/60 p-4 sm:p-5">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent">
        <Mail className="h-5 w-5 text-accent-foreground" aria-hidden />
      </div>
      <p className="mt-3 text-sm leading-relaxed [overflow-wrap:anywhere]">
        Wir haben einen {EMAIL_CHANGE_CODE_LENGTH}-stelligen Code an <strong>{email}</strong> geschickt. Er gilt{" "}
        {EMAIL_CHANGE_CODE_TTL_MINUTES} Minuten. Bis du ihn eingibst, bleibt deine bisherige Adresse aktiv.
      </p>

      <form
        noValidate
        className="mt-4 space-y-3"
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
          placeholder={"0".repeat(EMAIL_CHANGE_CODE_LENGTH)}
          value={code}
          onChange={(e) => handleChange(e.target.value)}
          onPaste={handlePaste}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          // 20px+: no iOS zoom on focus; 8 digits still fit at 320 px
          className="h-14 text-center text-xl font-semibold tabular-nums tracking-[0.2em] placeholder:text-muted-foreground/40 min-[375px]:text-2xl md:h-14 md:text-2xl"
        />
        {error && (
          <p id={errorId} role="alert" className="text-sm leading-snug text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" className="w-full sm:w-auto" disabled={checking || code.length !== EMAIL_CHANGE_CODE_LENGTH}>
            {checking ? "Wird geprüft …" : "Code bestätigen"}
          </Button>
          <Button type="button" variant="ghost" className="w-full sm:w-auto" onClick={onCancel} disabled={checking}>
            Abbrechen
          </Button>
        </div>
      </form>

      <div className="mt-4 border-t border-border/70 pt-3 text-sm text-muted-foreground">
        <p>Keine E-Mail da? Schau auch im Spam-Ordner nach.</p>
        <button
          type="button"
          onClick={resend}
          disabled={coolingDown || resending}
          className="-ml-1 mt-1 inline-flex min-h-11 items-center px-1 font-semibold text-foreground underline underline-offset-4 disabled:cursor-default disabled:font-medium disabled:text-muted-foreground disabled:no-underline"
        >
          {resending ? "Wird gesendet …" : coolingDown ? `Code erneut senden (in ${left} s)` : "Code erneut senden"}
        </button>
        {resendFeedback && (
          <p role={resendFeedback.ok ? "status" : "alert"} className={resendFeedback.ok ? "text-foreground" : "text-destructive"}>
            {resendFeedback.text}
          </p>
        )}
      </div>
    </div>
  );
}
