import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EMAIL_CHANGE_CODE_LENGTH, EMAIL_CHANGE_CODE_TTL_MINUTES, normalizeEmailChangeCode } from "@/lib/account";
import { emailCodeDigits } from "@/lib/konto";
import { isRateLimitError, RESEND_COOLDOWN_SECONDS, secondsLeft } from "@/lib/otp";

interface EmailCodeStepProps {
  /** The NEW address one code went to. */
  email: string;
  /** The current (old) login address the other code went to. */
  oldEmail: string;
  /** When those mails were requested (ms). */
  sentAt: number;
  /** Checks both codes (account-email "confirm"); throws an Error with a German message. */
  onConfirm: (codeNew: string, codeOld: string) => Promise<void>;
  /** Requests new codes to both addresses; throws like onConfirm (429 → isRateLimitError). */
  onResend: () => Promise<void>;
  onCancel: () => void;
}

type Field = "new" | "old";

/**
 * Step 2 of the e-mail change: one 8-digit code from the mail to the new
 * address and one from the mail to the current address. Both are needed, so a
 * stolen session (which can set a new password on its own) cannot move the
 * login to someone else's mailbox. Works like CodeEntry on /auth
 * (one-time-code autofill, resend with the same cooldown); once both fields
 * are filled by paste or autofill they are checked at once.
 */
export function EmailCodeStep({ email, oldEmail, sentAt, onConfirm, onResend, onCancel }: EmailCodeStepProps) {
  const newId = useId();
  const oldId = useId();
  const errorId = useId();
  const [codes, setCodes] = useState<Record<Field, string>>({ new: "", old: "" });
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

  const submit = async (values: Record<Field, string>) => {
    if (inFlight.current) return;
    const codeNew = normalizeEmailChangeCode(values.new);
    const codeOld = normalizeEmailChangeCode(values.old);
    if (!codeNew || !codeOld) {
      setError(
        !codeNew && !codeOld
          ? `Bitte gib beide Codes mit je ${EMAIL_CHANGE_CODE_LENGTH} Ziffern ein.`
          : !codeNew
            ? `Bitte gib alle ${EMAIL_CHANGE_CODE_LENGTH} Ziffern des Codes an die neue Adresse ein.`
            : `Bitte gib alle ${EMAIL_CHANGE_CODE_LENGTH} Ziffern des Codes an deine bisherige Adresse ein.`,
      );
      return;
    }
    inFlight.current = true;
    setChecking(true);
    setError(null);
    setResendFeedback(null);
    try {
      await onConfirm(codeNew, codeOld);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Das hat gerade nicht geklappt. Bitte versuch es noch einmal.");
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  };

  const update = (field: Field, digits: string, filledAtOnce: boolean) => {
    const next = { ...codes, [field]: digits };
    setCodes(next);
    setError(null);
    // Filled in one go (paste, iOS "Aus Mail" AutoFill) and the other code is there too: check right away
    if (
      filledAtOnce &&
      next.new.length === EMAIL_CHANGE_CODE_LENGTH &&
      next.old.length === EMAIL_CHANGE_CODE_LENGTH
    ) {
      void submit(next);
    }
  };

  const handleChange = (field: Field, raw: string) => {
    const digits = emailCodeDigits(raw);
    update(field, digits, digits.length - codes[field].length > 1);
  };

  const handlePaste = (field: Field) => (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = emailCodeDigits(e.clipboardData.getData("text"));
    if (!pasted) return;
    e.preventDefault();
    update(field, pasted, true);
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
      setCodes({ new: "", old: "" });
      setError(null);
      setResendFeedback({ ok: true, text: "Neue Codes sind unterwegs. Es gelten nur die Codes aus den neuesten E-Mails." });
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

  const inputProps = {
    type: "text",
    inputMode: "numeric" as const,
    autoComplete: "one-time-code",
    autoCapitalize: "none",
    autoCorrect: "off",
    spellCheck: false,
    placeholder: "0".repeat(EMAIL_CHANGE_CODE_LENGTH),
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errorId : undefined,
    // 20px+: no iOS zoom on focus; 8 digits still fit at 320 px
    className:
      "h-14 text-center text-xl font-semibold tabular-nums tracking-[0.2em] placeholder:text-muted-foreground/40 min-[375px]:text-2xl md:h-14 md:text-2xl",
  };

  return (
    <div className="mt-4 rounded-xl bg-secondary/60 p-4 sm:p-5">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent">
        <Mail className="h-5 w-5 text-accent-foreground" aria-hidden />
      </div>
      <p className="mt-3 text-sm leading-relaxed [overflow-wrap:anywhere]">
        Wir haben je einen {EMAIL_CHANGE_CODE_LENGTH}-stelligen Code an deine neue Adresse <strong>{email}</strong> und an
        deine bisherige Adresse <strong>{oldEmail}</strong> geschickt. Beide gelten {EMAIL_CHANGE_CODE_TTL_MINUTES} Minuten.
      </p>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Zur Sicherheit brauchen wir beide Codes. Bis du sie eingibst, bleibt deine bisherige Adresse aktiv.
      </p>

      <form
        noValidate
        className="mt-4 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(codes);
        }}
      >
        <div className="space-y-2">
          <Label htmlFor={newId}>Code an die neue Adresse</Label>
          <Input
            {...inputProps}
            id={newId}
            name="code_new"
            enterKeyHint="next"
            autoFocus
            value={codes.new}
            onChange={(e) => handleChange("new", e.target.value)}
            onPaste={handlePaste("new")}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={oldId}>Code an deine bisherige Adresse</Label>
          <Input
            {...inputProps}
            id={oldId}
            name="code_old"
            enterKeyHint="go"
            value={codes.old}
            onChange={(e) => handleChange("old", e.target.value)}
            onPaste={handlePaste("old")}
          />
        </div>
        {error && (
          <p id={errorId} role="alert" className="text-sm leading-snug text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="submit"
            className="w-full sm:w-auto"
            disabled={
              checking ||
              codes.new.length !== EMAIL_CHANGE_CODE_LENGTH ||
              codes.old.length !== EMAIL_CHANGE_CODE_LENGTH
            }
          >
            {checking ? "Wird geprüft …" : "Codes bestätigen"}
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
          {resending ? "Wird gesendet …" : coolingDown ? `Codes erneut senden (in ${left} s)` : "Codes erneut senden"}
        </button>
        {resendFeedback && (
          <p role={resendFeedback.ok ? "status" : "alert"} className={resendFeedback.ok ? "text-foreground" : "text-destructive"}>
            {resendFeedback.text}
          </p>
        )}
        <p className="mt-2">
          Kein Zugriff mehr auf deine bisherige Adresse? Dann schreib uns, die Adresse steht im{" "}
          <Link to="/impressum" className="inline-flex min-h-11 items-center font-semibold text-foreground underline underline-offset-4">
            Impressum
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
