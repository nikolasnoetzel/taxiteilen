import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type { EmailOtpType } from "@supabase/supabase-js";
import { ArrowLeft, Check, KeyRound } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "@/lib/api";
import { RECOVERY_CODE_TYPES, resetPasswordPath, SIGNUP_CODE_TYPES } from "@/lib/otp";
import { safeInternalPath } from "@/lib/redirect";
import { AGB_PAGE_VERSION } from "@/lib/terms-pages";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import CodeEntry from "@/components/CodeEntry";

type Mode = "login" | "signup" | "forgot" | "code";

/**
 * Where the code step came from:
 *  - signup:    after "Konto erstellen". auth-signup does not reveal whether the
 *               address had an account, so the mail holds a signup code or a
 *               recovery code (account exists / confirm & set password).
 *  - resend:    "Bestätigungs-E-Mail erneut senden" on the login form
 *  - confirm:   "Code eingeben" on the login form's not-confirmed notice,
 *               without a new mail: the code from the sign-up mail still
 *               counts after the app was reloaded while the person was in Mail
 *  - forgot:    after "Passwort vergessen" (recovery code, if there is an account)
 *  - have_code: "Code eingeben" under "Passwort vergessen", without a new mail
 */
type CodeFlow = { kind: "signup" | "resend" | "confirm" | "forgot" | "have_code"; email: string; sentAt: number | null };

const LOGIN_ERRORS: Record<string, string> = {
  invalid_credentials: "E-Mail oder Passwort ist falsch.",
  email_not_confirmed: "Bitte bestätige zuerst deine E-Mail-Adresse.",
  over_request_rate_limit: "Zu viele Versuche. Bitte warte einen Moment.",
};

const Auth = () => {
  const [params] = useSearchParams();
  // Only same-site paths are valid redirect targets (no open redirect)
  const redirect = safeInternalPath(params.get("redirect"), "/dashboard");
  const initialMode: Mode = params.get("forgot") ? "forgot" : params.get("mode") === "signup" ? "signup" : "login";

  const [mode, setMode] = useState<Mode>(initialMode);
  const [codeFlow, setCodeFlow] = useState<CodeFlow | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  // AGB § 3 Abs. 1, 2: three separate confirmations (auth-signup checks each)
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false);
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const consentComplete = termsAccepted && privacyAcknowledged && ageConfirmed;
  const [loading, setLoading] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  // While this tab checks a code, the session that appears is its result and
  // codeVerified decides where to go (redirect or /reset-password)
  const [verifyingHere, setVerifyingHere] = useState(false);
  const navigate = useNavigate();
  const { user } = useAuth();

  // Signed in, also from elsewhere (the mail link opened in another tab, the
  // session arrives through shared storage): on to the redirect
  useEffect(() => {
    if (user && !verifyingHere) navigate(redirect, { replace: true });
  }, [user, verifyingHere, navigate, redirect]);

  // A new step starts at the top: the sign-up form is taller than a phone
  // screen, and the much shorter code step would otherwise open scrolled down
  // to the footer.
  const firstModeRender = useRef(true);
  useEffect(() => {
    if (firstModeRender.current) {
      firstModeRender.current = false;
      return;
    }
    window.scrollTo(0, 0);
  }, [mode]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setUnconfirmed(false);
  };

  const handleLogin = async () => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      if (error.code === "email_not_confirmed") setUnconfirmed(true);
      throw new Error(LOGIN_ERRORS[error.code ?? ""] ?? error.message);
    }
    toast.success("Willkommen zurück!");
    navigate(redirect, { replace: true });
  };

  const showCodeStep = (kind: CodeFlow["kind"], sent: boolean) => {
    setCodeFlow({ kind, email: email.trim(), sentAt: sent ? Date.now() : null });
    setMode("code");
  };

  // Also "Code erneut senden" after sign-up: the very same request again, so
  // every case gets a fresh mail of its own kind and the answer still tells
  // nothing about the address (auth-signup's anti-enumeration).
  const register = () =>
    api.signUp({
      email: email.trim(),
      password,
      full_name: fullName.trim(),
      phone: phone.trim() || undefined,
      terms_accepted: true,
      privacy_acknowledged: true,
      age_confirmed: true,
      // The version /agb shows in this build; the server stores it when it is the current one
      terms_version: AGB_PAGE_VERSION,
      next: redirect,
    });

  const handleSignup = async () => {
    if (!termsAccepted) throw new Error("Bitte akzeptiere die AGB.");
    if (!privacyAcknowledged) throw new Error("Bitte bestätige, dass du die Datenschutzerklärung zur Kenntnis genommen hast.");
    if (!ageConfirmed) throw new Error("TaxiTeilen kannst du erst ab 18 Jahren nutzen. Bitte bestätige dein Alter.");
    await register();
    showCodeStep("signup", true);
  };

  const handleForgot = async () => {
    await api.recoverPassword(email.trim());
    showCodeStep("forgot", true);
  };

  const enterExistingCode = (kind: "have_code" | "confirm") => (e: React.MouseEvent<HTMLButtonElement>) => {
    // The address must be valid; the browser's own hint shows what is wrong
    if (!e.currentTarget.form?.reportValidity()) return;
    showCodeStep(kind, false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === "login") await handleLogin();
      else if (mode === "signup") await handleSignup();
      else if (mode === "forgot") await handleForgot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unbekannter Fehler");
    } finally {
      setLoading(false);
    }
  };

  const resendConfirmation = async () => {
    setLoading(true);
    try {
      await api.resendConfirmation(email.trim(), password, redirect);
      showCodeStep("resend", true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unbekannter Fehler");
    } finally {
      setLoading(false);
    }
  };

  const resendCode = async () => {
    if (!codeFlow) return;
    if (codeFlow.kind === "signup") await register();
    // Not auth-recover: for an unconfirmed account it would replace the password just chosen
    else if (codeFlow.kind === "resend" || codeFlow.kind === "confirm") {
      await api.resendConfirmation(codeFlow.email, password, redirect);
    } else await api.recoverPassword(codeFlow.email);
  };

  const codeVerified = (type: EmailOtpType) => {
    if (type === "recovery") {
      // Recovery code: signed in, the password is set next (also for a new
      // account whose address had an earlier unconfirmed registration)
      navigate(resetPasswordPath(redirect), { replace: true });
      return;
    }
    toast.success("E-Mail bestätigt. Willkommen bei TaxiTeilen!");
    navigate(redirect, { replace: true });
  };

  const leaveCodeStep = () => {
    const kind = codeFlow?.kind;
    switchMode(kind === "signup" ? "signup" : kind === "resend" || kind === "confirm" ? "login" : "forgot");
  };

  // Sign-up codes only: confirmed through the link instead (in the iOS
  // home-screen web app it opens Safari and uses up the code), the account
  // is ready and the password the person chose works
  const signupFlow = codeFlow?.kind === "signup" || codeFlow?.kind === "resend" || codeFlow?.kind === "confirm";

  const copy = useMemo(() => {
    switch (mode) {
      case "signup":
        return { title: "Konto erstellen", sub: "In einer Minute startklar: Taxi teilen, Kosten teilen." };
      case "forgot":
        return { title: "Passwort vergessen?", sub: "Wir schicken dir einen Code, mit dem du ein neues festlegst." };
      case "code":
        // One line even at 320 px, so field and button stay above the fold
        return { title: "Code eingeben", sub: "" };
      default:
        return { title: "Willkommen zurück", sub: "Melde dich an, um Fahrten anzubieten oder mitzufahren." };
    }
  }, [mode]);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex flex-1 items-start justify-center px-5 py-8 sm:py-12 md:items-center md:px-4 md:py-20">
        <div className="w-full max-w-md">
          {mode !== "login" && (
            <button
              type="button"
              onClick={mode === "code" ? leaveCodeStep : () => switchMode("login")}
              className="-mt-2.5 mb-3.5 inline-flex items-center gap-1.5 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" /> {mode === "code" ? "Zurück" : "Zur Anmeldung"}
            </button>
          )}

          <h1 className="text-4xl font-bold md:text-5xl">{copy.title}</h1>
          {copy.sub && <p className="mt-3 text-muted-foreground">{copy.sub}</p>}

          {mode === "code" && codeFlow ? (
            <CodeEntry
              // A new mail request starts the step afresh (cooldown, input)
              key={`${codeFlow.kind}:${codeFlow.sentAt ?? "none"}`}
              email={codeFlow.email}
              types={codeFlow.kind === "forgot" ? RECOVERY_CODE_TYPES : SIGNUP_CODE_TYPES}
              sentAt={codeFlow.sentAt}
              onResend={resendCode}
              onVerified={codeVerified}
              onVerifying={setVerifyingHere}
              invalidHint={
                signupFlow && (
                  <p>
                    Schon über den Link in der E-Mail bestätigt?{" "}
                    <button
                      type="button"
                      onClick={() => switchMode("login")}
                      className="-mx-1 -my-2.5 px-1 py-2.5 font-semibold text-foreground underline underline-offset-4"
                    >
                      Mit Passwort anmelden
                    </button>
                  </p>
                )
              }
              // Wording that fits every case auth-signup / auth-recover may have
              // hit: it never says whether the address has an account
              intro={
                codeFlow.kind === "forgot" ? (
                  <p>
                    Falls es ein Konto für <strong>{codeFlow.email}</strong> gibt, haben wir dir eine E-Mail mit einem
                    Code geschickt. Gib ihn hier ein, um ein neues Passwort festzulegen.
                  </p>
                ) : codeFlow.kind === "have_code" || codeFlow.kind === "confirm" ? (
                  <p>
                    Gib den Code aus unserer E-Mail an <strong>{codeFlow.email}</strong> ein. Es gilt immer der Code
                    aus der neuesten E-Mail.
                  </p>
                ) : (
                  <p>
                    Wir haben dir eine E-Mail an <strong>{codeFlow.email}</strong> geschickt. Gib den Code daraus hier
                    ein.
                  </p>
                )
              }
              resentNotice={
                signupFlow
                  ? "Neue E-Mail ist unterwegs. Nimm den Code aus der neuesten E-Mail, ältere gelten nicht mehr."
                  : "Falls es ein Konto gibt, ist eine neue E-Mail unterwegs. Nimm den Code aus der neuesten E-Mail."
              }
            />
          ) : (
            <form onSubmit={handleSubmit} className="mt-8 space-y-5 rounded-2xl border border-border/70 bg-card p-5 shadow-lift sm:p-6">
              {mode === "signup" && (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="fullName">Vor- und Nachname</Label>
                    <Input
                      id="fullName"
                      autoComplete="name"
                      autoCapitalize="words"
                      enterKeyHint="next"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      required
                      minLength={2}
                      maxLength={80}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="phone">
                      Handynummer <span className="font-normal text-muted-foreground">(optional, für den Treffpunkt)</span>
                    </Label>
                    <Input
                      id="phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      enterKeyHint="next"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+49 …"
                      maxLength={30}
                    />
                  </div>
                </>
              )}

              <div className="space-y-2">
                <Label htmlFor="email">E-Mail</Label>
                <Input
                  id="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint={mode === "forgot" ? "send" : "next"}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              {mode !== "forgot" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="password">Passwort</Label>
                    {mode === "login" && (
                      <button
                        type="button"
                        onClick={() => switchMode("forgot")}
                        className="-my-3 -mr-2 px-2 py-3 text-[13px] font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline md:text-xs"
                      >
                        Passwort vergessen?
                      </button>
                    )}
                  </div>
                  <Input
                    id="password"
                    type="password"
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                    enterKeyHint={mode === "signup" ? "next" : "go"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={mode === "signup" ? 8 : 1}
                    maxLength={72}
                  />
                  {mode === "signup" && (
                    <p className="text-xs text-muted-foreground">Mindestens 8 Zeichen.</p>
                  )}
                </div>
              )}

              {mode === "signup" && (
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    <Checkbox
                      id="terms"
                      className="mt-0.5"
                      checked={termsAccepted}
                      onCheckedChange={(checked) => setTermsAccepted(checked === true)}
                      aria-required="true"
                    />
                    <label htmlFor="terms" className="text-sm leading-snug text-muted-foreground">
                      Ich akzeptiere die{" "}
                      <Link to="/agb" className="py-2 font-medium text-foreground underline underline-offset-4" target="_blank">AGB</Link>.
                    </label>
                  </div>
                  <div className="flex items-start gap-3">
                    <Checkbox
                      id="privacy"
                      className="mt-0.5"
                      checked={privacyAcknowledged}
                      onCheckedChange={(checked) => setPrivacyAcknowledged(checked === true)}
                      aria-required="true"
                    />
                    <label htmlFor="privacy" className="text-sm leading-snug text-muted-foreground">
                      Ich habe die{" "}
                      <Link to="/datenschutz" className="py-2 font-medium text-foreground underline underline-offset-4" target="_blank">Datenschutzerklärung</Link>{" "}
                      zur Kenntnis genommen.
                    </label>
                  </div>
                  <div className="flex items-start gap-3">
                    <Checkbox
                      id="age"
                      className="mt-0.5"
                      checked={ageConfirmed}
                      onCheckedChange={(checked) => setAgeConfirmed(checked === true)}
                      aria-required="true"
                    />
                    <label htmlFor="age" className="text-sm leading-snug text-muted-foreground">
                      Ich bin mindestens 18 Jahre alt.
                    </label>
                  </div>
                </div>
              )}

              {unconfirmed && mode === "login" && (
                <div className="rounded-xl bg-secondary p-4 text-sm">
                  <p>Dein Konto ist noch nicht bestätigt. Gib den Code aus unserer E-Mail ein oder lass dir eine neue schicken.</p>
                  <div className="-mb-2.5 -mt-0.5 flex flex-col items-start">
                    {/* No new mail: the code the person already has keeps working */}
                    <button
                      type="button"
                      onClick={enterExistingCode("confirm")}
                      disabled={loading}
                      className="inline-flex items-center gap-1.5 py-2.5 text-left font-semibold underline underline-offset-4"
                    >
                      <KeyRound className="h-3.5 w-3.5" /> Code eingeben
                    </button>
                    <button
                      type="button"
                      onClick={resendConfirmation}
                      disabled={loading}
                      className="inline-flex items-center gap-1.5 py-2.5 text-left font-semibold underline underline-offset-4"
                    >
                      <Check className="h-3.5 w-3.5" /> Bestätigungs-E-Mail erneut senden
                    </button>
                  </div>
                </div>
              )}

              <Button
                type="submit"
                size="lg"
                className="w-full"
                disabled={loading || (mode === "signup" && !consentComplete)}
              >
                {loading
                  ? "Einen Moment …"
                  : mode === "login"
                    ? "Anmelden"
                    : mode === "signup"
                      ? "Konto erstellen"
                      : "Code senden"}
              </Button>

              {mode === "forgot" && (
                <p className="text-center text-sm text-muted-foreground">
                  Du hast schon einen Code?{" "}
                  <button
                    type="button"
                    onClick={enterExistingCode("have_code")}
                    className="-mx-1 -my-2.5 px-1 py-2.5 font-semibold text-foreground underline underline-offset-4"
                  >
                    Code eingeben
                  </button>
                </p>
              )}
            </form>
          )}

          {(mode === "login" || mode === "signup") && (
            <p className="mt-6 text-center text-sm text-muted-foreground">
              {mode === "login" ? "Neu bei TaxiTeilen?" : "Schon ein Konto?"}{" "}
              <button
                type="button"
                onClick={() => switchMode(mode === "login" ? "signup" : "login")}
                className="-mx-1 -my-2.5 px-1 py-2.5 font-semibold text-foreground underline underline-offset-4"
              >
                {mode === "login" ? "Konto erstellen" : "Anmelden"}
              </button>
            </p>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Auth;
