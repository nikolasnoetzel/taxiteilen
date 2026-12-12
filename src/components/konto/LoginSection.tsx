import { useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, LogOut } from "lucide-react";
import { toast } from "sonner";
import CodeEntry from "@/components/CodeEntry";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/contexts/AuthContext";
import { MY_ACCOUNT_QUERY_KEY } from "@/hooks/use-account";
import { supabase } from "@/integrations/supabase/client";
import { api } from "@/lib/api";
import { passwordChangeProblem, PASSWORD_MIN_LENGTH } from "@/lib/konto";
import { RECOVERY_CODE_TYPES, resetPasswordPath } from "@/lib/otp";
import { EmailCodeStep } from "./EmailCodeStep";
import { FormError, KontoBlock, KontoSection } from "./KontoSection";
import type { KontoExit } from "./types";

/** Mein Konto → Anmeldung: e-mail address, password, sign out everywhere. */
export function LoginSection({ email, exit }: { email: string; exit: KontoExit }) {
  return (
    <KontoSection id="anmeldung" title="Anmeldung">
      <KontoBlock title="E-Mail-Adresse">
        <EmailChange current={email} />
      </KontoBlock>
      <KontoBlock title="Passwort">
        <PasswordChange email={email} />
      </KontoBlock>
      <KontoBlock title="Auf allen Geräten abmelden">
        <SignOutEverywhere exit={exit} />
      </KontoBlock>
    </KontoSection>
  );
}

// ---------------------------------------------------------------------------
// E-mail address
// ---------------------------------------------------------------------------

type EmailStep = { kind: "closed" } | { kind: "form" } | { kind: "code"; email: string; oldEmail: string; sentAt: number };

function EmailChange({ current }: { current: string }) {
  const queryClient = useQueryClient();
  const errorId = useId();
  const [step, setStep] = useState<EmailStep>({ kind: "closed" });
  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setStep({ kind: "closed" });
    setNewEmail("");
    setPassword("");
    setError(null);
  };

  const start = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!e.currentTarget.reportValidity()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.startEmailChange(newEmail.trim(), password);
      setStep({ kind: "code", email: res.email, oldEmail: res.old_email || current, sentAt: Date.now() });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (codeNew: string, codeOld: string) => {
    const res = await api.confirmEmailChange(codeNew, codeOld);
    // The session's JWT still carries the old address until it is refreshed
    try {
      await supabase.auth.refreshSession();
    } catch {
      /* the next automatic refresh picks it up */
    }
    await queryClient.invalidateQueries({ queryKey: [MY_ACCOUNT_QUERY_KEY] });
    toast.success(`Erledigt. Du meldest dich jetzt mit ${res.email} an.`);
    reset();
  };

  const resend = async () => {
    if (step.kind !== "code") return;
    await api.startEmailChange(step.email, password);
  };

  const cancel = () => {
    // Drops the open code on the server; nothing to tell the person if it fails (it expires anyway)
    if (step.kind === "code") void api.cancelEmailChange().catch(() => undefined);
    reset();
  };

  return (
    <>
      <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
        Du meldest dich mit <strong className="font-semibold text-foreground">{current}</strong> an. Dorthin
        schicken wir auch alle E-Mails zu deinen Fahrten.
      </p>

      {step.kind === "closed" && (
        <Button variant="outline" className="mt-3 w-full sm:w-auto" onClick={() => setStep({ kind: "form" })}>
          E-Mail-Adresse ändern
        </Button>
      )}

      {step.kind === "form" && (
        <form onSubmit={start} className="mt-4 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="konto-new-email">Neue E-Mail-Adresse</Label>
            <Input
              id="konto-new-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              required
              value={newEmail}
              onChange={(e) => {
                setNewEmail(e.target.value);
                setError(null);
              }}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="konto-email-password">Aktuelles Passwort</Label>
            <Input
              id="konto-email-password"
              type="password"
              autoComplete="current-password"
              enterKeyHint="send"
              required
              maxLength={72}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError(null);
              }}
              aria-describedby="konto-email-password-hint"
            />
            <p id="konto-email-password-hint" className="text-sm text-muted-foreground">
              Zur Sicherheit. Danach schicken wir je einen Code an die neue und an deine bisherige Adresse.
            </p>
          </div>
          <FormError id={errorId}>{error}</FormError>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" className="w-full sm:w-auto" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              Code senden
            </Button>
            <Button type="button" variant="ghost" className="w-full sm:w-auto" onClick={reset} disabled={busy}>
              Abbrechen
            </Button>
          </div>
        </form>
      )}

      {step.kind === "code" && (
        <EmailCodeStep
          key={step.sentAt}
          email={step.email}
          oldEmail={step.oldEmail}
          sentAt={step.sentAt}
          onConfirm={confirm}
          onResend={resend}
          onCancel={cancel}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Password
// ---------------------------------------------------------------------------

type PasswordStep = { kind: "closed" } | { kind: "form" } | { kind: "code"; sentAt: number };

function PasswordChange({ email }: { email: string }) {
  const navigate = useNavigate();
  const errorId = useId();
  const [step, setStep] = useState<PasswordStep>({ kind: "closed" });
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setStep({ kind: "closed" });
    setCurrent("");
    setNext("");
    setRepeat("");
    setError(null);
  };

  const change = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = passwordChangeProblem(current, next, repeat);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(current, next);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
      return;
    }
    // A new password ends the other sessions (someone may know the old one)
    let othersOut = false;
    try {
      const { error: signOutError } = await supabase.auth.signOut({ scope: "others" });
      othersOut = !signOutError;
    } catch {
      othersOut = false;
    }
    setBusy(false);
    toast.success(
      othersOut
        ? "Passwort geändert. Auf deinen anderen Geräten bist du jetzt abgemeldet."
        : "Passwort geändert.",
    );
    reset();
  };

  const sendCode = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.recoverPassword(email);
      setStep({ kind: "code", sentAt: Date.now() });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const field = (
    id: string,
    label: string,
    value: string,
    set: (v: string) => void,
    autoComplete: string,
    hint?: string,
  ) => (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="password"
        autoComplete={autoComplete}
        maxLength={72}
        value={value}
        onChange={(e) => {
          set(e.target.value);
          setError(null);
        }}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );

  if (step.kind === "code") {
    return (
      <>
        <CodeEntry
          key={step.sentAt}
          email={email}
          types={RECOVERY_CODE_TYPES}
          sentAt={step.sentAt}
          onResend={async () => {
            await api.recoverPassword(email);
          }}
          // Signed in with the code: the new password is set on /reset-password, then back here
          onVerified={() => navigate(resetPasswordPath("/konto"), { replace: true })}
          intro={
            <p>
              Wir haben dir einen Code an <strong>{email}</strong> geschickt. Gib ihn hier ein, danach legst du ein
              neues Passwort fest.
            </p>
          }
          resentNotice="Neue E-Mail ist unterwegs. Nimm den Code aus der neuesten E-Mail."
        />
        <Button variant="ghost" className="mt-2 w-full sm:w-auto" onClick={reset}>
          Abbrechen
        </Button>
      </>
    );
  }

  return (
    <>
      <p className="mt-1 text-sm text-muted-foreground">
        Für ein neues Passwort brauchst du dein aktuelles oder einen Code, den wir dir per E-Mail schicken.
      </p>

      {step.kind === "closed" && (
        <Button variant="outline" className="mt-3 w-full sm:w-auto" onClick={() => setStep({ kind: "form" })}>
          Passwort ändern
        </Button>
      )}

      {step.kind === "form" && (
        <form onSubmit={change} noValidate className="mt-4 space-y-4">
          {field("konto-current-password", "Aktuelles Passwort", current, setCurrent, "current-password")}
          {field(
            "konto-new-password",
            "Neues Passwort",
            next,
            setNext,
            "new-password",
            `Mindestens ${PASSWORD_MIN_LENGTH} Zeichen. Danach wirst du auf deinen anderen Geräten abgemeldet.`,
          )}
          {field("konto-repeat-password", "Neues Passwort wiederholen", repeat, setRepeat, "new-password")}
          <FormError id={errorId}>{error}</FormError>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" className="w-full sm:w-auto" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              Passwort ändern
            </Button>
            <Button type="button" variant="ghost" className="w-full sm:w-auto" onClick={reset} disabled={busy}>
              Abbrechen
            </Button>
          </div>
        </form>
      )}

      {step.kind === "closed" && <FormError id={errorId}>{error}</FormError>}
      {/* Also for accounts without a password of their own */}
      <p className="mt-3 text-sm text-muted-foreground">
        Passwort vergessen oder noch keins?{" "}
        <button
          type="button"
          onClick={sendCode}
          disabled={busy}
          className="-mx-1 -my-3 inline-flex min-h-11 items-center px-1 text-left font-semibold text-foreground underline underline-offset-4"
        >
          Code per E-Mail schicken
        </button>
      </p>
    </>
  );
}

// ---------------------------------------------------------------------------
// Sign out everywhere
// ---------------------------------------------------------------------------

function SignOutEverywhere({ exit }: { exit: KontoExit }) {
  const { signOutEverywhere } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    exit.begin();
    const ok = await signOutEverywhere();
    if (!ok) {
      // signOutEverywhere already said what went wrong; the person stays signed in
      exit.abort();
      setBusy(false);
      return;
    }
    toast.success("Du bist jetzt auf allen Geräten abgemeldet, auch auf diesem.");
    navigate("/auth", { replace: true });
  };

  return (
    <>
      <p className="mt-1 text-sm text-muted-foreground">
        Meldet dich überall ab, wo du gerade angemeldet bist, auch hier. Hilfreich, wenn du dich an einem fremden
        Gerät nicht abgemeldet hast.
      </p>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="outline" className="mt-3 w-full sm:w-auto" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <LogOut />}
            Überall abmelden
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Auf allen Geräten abmelden?</AlertDialogTitle>
            <AlertDialogDescription>
              Du wirst auf jedem Handy, Tablet und Computer abgemeldet, auch auf diesem. Danach meldest du dich mit
              deiner E-Mail-Adresse und deinem Passwort wieder an.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0">
            <AlertDialogCancel className="mt-0">Abbrechen</AlertDialogCancel>
            <Button onClick={run} disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              Überall abmelden
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
