import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { EmailOtpType } from "@supabase/supabase-js";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { safeInternalPath } from "@/lib/redirect";
import { resetPasswordPath } from "@/lib/otp";

const ALLOWED_TYPES: EmailOtpType[] = ["signup", "recovery", "email", "magiclink", "invite", "email_change"];

/**
 * Landing page of the links in our own account e-mails
 * (auth-signup / auth-recover): exchanges the token hash for a session.
 * The same mails carry a code for the same token (CodeEntry on /auth), which
 * ends in the same places: recovery → /reset-password, signup → `next`.
 */
const AuthConfirm = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  const started = useRef(false); // StrictMode runs effects twice; a token works once

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const tokenHash = params.get("token_hash");
    const type = params.get("type") as EmailOtpType | null;
    if (!tokenHash || !type || !ALLOWED_TYPES.includes(type)) {
      setFailed(true);
      return;
    }

    supabase.auth.verifyOtp({ token_hash: tokenHash, type }).then(({ error }) => {
      if (error) {
        setFailed(true);
        return;
      }
      if (type === "recovery") {
        // "Confirm & set password" links carry the sign-up's `next`
        navigate(resetPasswordPath(params.get("next")), { replace: true });
      } else {
        toast.success("E-Mail bestätigt — willkommen bei TaxiTeilen!");
        navigate(safeInternalPath(params.get("next"), "/dashboard"), { replace: true });
      }
    });
  }, [params, navigate]);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar />
      <main className="flex flex-1 items-center justify-center px-5 py-10 sm:py-16 md:px-4">
        {failed ? (
          <div className="w-full max-w-md text-center">
            <h1 className="text-3xl font-bold">Link abgelaufen</h1>
            <p className="mt-3 text-muted-foreground">
              Dieser Link ist ungültig oder wurde schon benutzt. Fordere einfach einen neuen an.
            </p>
            <Button className="mt-8 w-full sm:w-auto" onClick={() => navigate("/auth", { replace: true })}>
              Zur Anmeldung
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-3 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" /> Einen Moment …
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
};

export default AuthConfirm;
