import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { safeInternalPath } from "@/lib/redirect";

/**
 * Set a password. Reached from every recovery link (/auth/confirm signs the
 * user in first) and every recovery code typed on /auth (CodeEntry):
 * "Passwort vergessen?", the "account exists" notice, and the "confirm & set
 * password" mail auth-signup sends to a new user whose address already had an
 * unconfirmed registration. Neither link nor code carries a marker that tells
 * these apart, so the wording fits both new and existing accounts.
 * `?next=` (same-site only) is where to go once the password is saved.
 * Also usable by a signed-in user who wants to change the password.
 */
const ResetPassword = () => {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeInternalPath(params.get("next"), "/dashboard");

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      toast.error("Dein Passwort braucht mindestens 8 Zeichen.");
      return;
    }
    if (password !== confirmPassword) {
      toast.error("Die Passwörter stimmen nicht überein.");
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      toast.success("Passwort gespeichert.");
      navigate(next, { replace: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unbekannter Fehler");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex flex-1 items-start justify-center px-5 py-8 sm:py-12 md:items-center md:px-4 md:py-20">
        <div className="w-full max-w-md">
          {loading ? (
            <div className="flex items-center justify-center gap-3 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" /> Einen Moment …
            </div>
          ) : !user ? (
            <div className="text-center">
              <h1 className="text-3xl font-bold">Code oder Link abgelaufen</h1>
              <p className="mt-3 text-muted-foreground">
                Fordere auf der Anmeldeseite einen neuen Code an, um dein Passwort festzulegen.
              </p>
              <Button className="mt-8 w-full sm:w-auto" onClick={() => navigate("/auth?forgot=1")}>
                Neuen Code anfordern
              </Button>
            </div>
          ) : (
            <>
              <h1 className="text-4xl font-bold md:text-5xl">Passwort festlegen</h1>
              <p className="mt-3 text-muted-foreground [overflow-wrap:anywhere]">Für {user.email}</p>
              <form onSubmit={handleReset} className="mt-8 space-y-5 rounded-2xl border border-border/70 bg-card p-5 shadow-lift sm:p-6">
                <div className="space-y-2">
                  <Label htmlFor="password">Neues Passwort</Label>
                  <Input
                    id="password"
                    type="password"
                    autoComplete="new-password"
                    enterKeyHint="next"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={8}
                    maxLength={72}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="confirmPassword">Wiederholen</Label>
                  <Input
                    id="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    enterKeyHint="done"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    minLength={8}
                    maxLength={72}
                  />
                </div>
                <Button type="submit" size="lg" className="w-full" disabled={saving}>
                  {saving ? "Speichern …" : "Passwort festlegen"}
                </Button>
              </form>
            </>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default ResetPassword;
