import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Check, Mail } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";

type Mode = "login" | "signup" | "forgot" | "sent";

/** Only same-site paths are valid redirect targets (no open redirect). */
export function safeRedirect(raw: string | null): string {
  return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/dashboard";
}

const LOGIN_ERRORS: Record<string, string> = {
  invalid_credentials: "E-Mail oder Passwort ist falsch.",
  email_not_confirmed: "Bitte bestätige zuerst deine E-Mail-Adresse.",
  over_request_rate_limit: "Zu viele Versuche — bitte warte einen Moment.",
};

const Auth = () => {
  const [params] = useSearchParams();
  const redirect = safeRedirect(params.get("redirect"));
  const initialMode: Mode = params.get("forgot") ? "forgot" : params.get("mode") === "signup" ? "signup" : "login";

  const [mode, setMode] = useState<Mode>(initialMode);
  const [sentKind, setSentKind] = useState<"signup" | "resend" | "forgot">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const navigate = useNavigate();
  const { user } = useAuth();

  useEffect(() => {
    if (user) navigate(redirect, { replace: true });
  }, [user, navigate, redirect]);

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

  const handleSignup = async () => {
    if (!termsAccepted) throw new Error("Bitte akzeptiere AGB und Datenschutzerklärung.");
    await api.signUp({
      email: email.trim(),
      password,
      full_name: fullName.trim(),
      phone: phone.trim() || undefined,
      terms_accepted: true,
      next: redirect,
    });
    setSentKind("signup");
    setMode("sent");
  };

  const handleForgot = async () => {
    await api.recoverPassword(email.trim());
    setSentKind("forgot");
    setMode("sent");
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
      setSentKind("resend");
      setMode("sent");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unbekannter Fehler");
    } finally {
      setLoading(false);
    }
  };

  const copy = useMemo(() => {
    switch (mode) {
      case "signup":
        return { title: "Konto erstellen", sub: "In einer Minute startklar — Taxi teilen, Kosten teilen." };
      case "forgot":
        return { title: "Passwort vergessen?", sub: "Wir schicken dir einen Link, mit dem du ein neues festlegst." };
      case "sent":
        return { title: "Schau in dein Postfach", sub: "" };
      default:
        return { title: "Willkommen zurück", sub: "Melde dich an, um Fahrten anzubieten oder mitzufahren." };
    }
  }, [mode]);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex flex-1 items-start justify-center px-5 py-8 sm:py-12 md:items-center md:px-4 md:py-20">
        <div className="w-full max-w-md">
          {mode !== "login" && mode !== "sent" && (
            <button
              type="button"
              onClick={() => switchMode("login")}
              className="-mt-2.5 mb-3.5 inline-flex items-center gap-1.5 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" /> Zur Anmeldung
            </button>
          )}

          <h1 className="text-4xl font-bold md:text-5xl">{copy.title}</h1>
          {copy.sub && <p className="mt-3 text-muted-foreground">{copy.sub}</p>}

          {mode === "sent" ? (
            <div className="mt-8 rounded-2xl border border-border/70 bg-card p-5 shadow-lift sm:p-6">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent">
                <Mail className="h-5 w-5 text-accent-foreground" />
              </div>
              <p className="mt-4 leading-relaxed [overflow-wrap:anywhere]">
                {sentKind === "forgot"
                  ? <>Falls es ein Konto für <strong>{email}</strong> gibt, ist ein Link zum Zurücksetzen unterwegs.</>
                  : <>Wir haben dir einen Bestätigungslink an <strong>{email}</strong> geschickt. Klick ihn an — danach bist du direkt angemeldet.</>}
              </p>
              <p className="mt-3 text-sm text-muted-foreground">
                Nichts angekommen? Prüfe den Spam-Ordner. Ein neuer Link ist nach einer Minute möglich.
              </p>
              <Button variant="outline" className="mt-6 w-full" onClick={() => switchMode("login")}>
                Zur Anmeldung
              </Button>
            </div>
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
                <div className="flex items-start gap-3">
                  <Checkbox
                    id="terms"
                    className="mt-0.5"
                    checked={termsAccepted}
                    onCheckedChange={(checked) => setTermsAccepted(checked === true)}
                  />
                  <label htmlFor="terms" className="text-sm leading-snug text-muted-foreground">
                    Ich akzeptiere die{" "}
                    <Link to="/agb" className="py-2 font-medium text-foreground underline underline-offset-4" target="_blank">AGB</Link>{" "}
                    und die{" "}
                    <Link to="/datenschutz" className="py-2 font-medium text-foreground underline underline-offset-4" target="_blank">Datenschutzerklärung</Link>.
                  </label>
                </div>
              )}

              {unconfirmed && mode === "login" && (
                <div className="rounded-xl bg-secondary p-4 text-sm">
                  <p>Dein Konto ist noch nicht bestätigt.</p>
                  <button
                    type="button"
                    onClick={resendConfirmation}
                    disabled={loading}
                    className="-mb-2.5 -mt-0.5 inline-flex items-center gap-1.5 py-2.5 text-left font-semibold underline underline-offset-4"
                  >
                    <Check className="h-3.5 w-3.5" /> Bestätigungslink erneut senden
                  </button>
                </div>
              )}

              <Button
                type="submit"
                size="lg"
                className="w-full"
                disabled={loading || (mode === "signup" && !termsAccepted)}
              >
                {loading
                  ? "Einen Moment …"
                  : mode === "login"
                    ? "Anmelden"
                    : mode === "signup"
                      ? "Konto erstellen"
                      : "Link senden"}
              </Button>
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
