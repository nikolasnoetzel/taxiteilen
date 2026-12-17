// Mein Konto (/konto, signed in only): profile, sign-in, payments, payouts,
// e-mail settings, data export and account deletion. Backend: migration
// 20261213100000_account (get_my_account, profile column grants) and the edge
// functions account-email, account-password, account-export, account-delete
// and stripe-customer-portal.
import { useEffect, useMemo, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowLeft, Loader2 } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { ConnectStatus } from "@/components/ConnectStatus";
import { KontoSection } from "@/components/konto/KontoSection";
import { LoginSection } from "@/components/konto/LoginSection";
import { NotificationsSection } from "@/components/konto/NotificationsSection";
import { PaymentsSection } from "@/components/konto/PaymentsSection";
import { OpenTopupNotice } from "@/components/konto/OpenTopupNotice";
import { PersonalSection } from "@/components/konto/PersonalSection";
import { PrivacySection } from "@/components/konto/PrivacySection";
import type { KontoExit } from "@/components/konto/types";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccount } from "@/hooks/use-account";
import { showPayoutSection } from "@/lib/konto";

const Konto = () => {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const { data: account, isPending, isError, refetch, isRefetching } = useMyAccount();

  // Signed out: to the login, and back here afterwards. Not while this page
  // ends the session on purpose (sign out everywhere, delete): those go on
  // to their own page.
  const leaving = useRef(false);
  const exit = useMemo<KontoExit>(
    () => ({
      begin: () => {
        leaving.current = true;
      },
      abort: () => {
        leaving.current = false;
      },
    }),
    [],
  );
  useEffect(() => {
    if (!loading && !user && !leaving.current) navigate("/auth?redirect=/konto", { replace: true });
  }, [loading, user, navigate]);

  const payouts = showPayoutSection(account);
  const sections = [
    { id: "persoenliches", label: "Persönliches" },
    { id: "anmeldung", label: "Anmeldung" },
    { id: "bezahlen", label: "Bezahlen" },
    ...(payouts ? [{ id: "auszahlungen", label: "Auszahlungen" }] : []),
    { id: "benachrichtigungen", label: "Benachrichtigungen" },
    { id: "datenschutz", label: "Datenschutz" },
  ];
  const email = account?.email ?? user?.email ?? "";

  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />

      <main className="flex-1">
        <div className="container max-w-3xl pb-12 pt-5 sm:pt-8 md:pb-16 md:pt-12">
          <Link
            to="/dashboard"
            className="-mt-3 mb-1 inline-flex items-center gap-1.5 py-3 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" /> Meine Fahrten
          </Link>

          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
            <h1 className="text-3xl font-bold md:text-4xl">Mein Konto</h1>
            {email && <p className="mt-2 text-muted-foreground [overflow-wrap:anywhere]">{email}</p>}
          </motion.div>

          {!user || isPending ? (
            <div className="flex items-center justify-center py-16 text-muted-foreground">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Laden …
            </div>
          ) : isError || !account ? (
            <div className="mt-8 rounded-2xl border border-dashed border-border p-6 text-center sm:p-8">
              <p className="text-sm text-muted-foreground">
                {isError
                  ? "Dein Konto konnte gerade nicht geladen werden. Bitte prüfe deine Verbindung."
                  : "Dein Profil wurde nicht gefunden. Bitte melde dich neu an."}
              </p>
              {isError && (
                <Button variant="outline" className="mt-4" onClick={() => void refetch()} disabled={isRefetching}>
                  {isRefetching && <Loader2 className="animate-spin" />}
                  Noch einmal versuchen
                </Button>
              )}
            </div>
          ) : (
            <>
              {/* Jump to a section; scrolls sideways on phones, wraps from sm up
                  (a mouse cannot easily scroll a row sideways) */}
              <nav aria-label="Bereiche" className="-mx-5 mt-6 overflow-x-auto px-5 no-scrollbar sm:mx-0 sm:overflow-visible sm:px-0">
                <ul className="flex w-max gap-2 sm:w-auto sm:flex-wrap">
                  {sections.map((s) => (
                    <li key={s.id}>
                      <a
                        href={`#${s.id}`}
                        className="inline-flex h-11 items-center rounded-full border border-border bg-card px-4 text-sm font-semibold transition-colors hover:border-foreground md:h-10"
                      >
                        {s.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>

              <div className="mt-6 space-y-5">
                <OpenTopupNotice />
                <PersonalSection account={account} />
                <LoginSection email={email} exit={exit} />
                <PaymentsSection />
                {payouts && (
                  <KontoSection
                    id="auszahlungen"
                    title="Auszahlungen"
                    intro="Für Fahrten, die du anbietest: Die Anteile deiner Mitfahrenden überweisen wir über Stripe auf dein Bankkonto."
                  >
                    <ConnectStatus returnPath="/konto" />
                  </KontoSection>
                )}
                <NotificationsSection key={String(account.reminder_emails)} reminderEmails={account.reminder_emails} />
                <PrivacySection exit={exit} />
              </div>
            </>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default Konto;
