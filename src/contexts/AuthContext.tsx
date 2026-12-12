import { createContext, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { CREATE_RIDE_DRAFT_KEY, ONBOARDING_NEXT_KEY } from "@/lib/api";

/**
 * Per-tab leftovers of the signed-in account (CreateRide's form draft, where
 * Stripe onboarding continues). Removed on sign-out so the next person on a
 * shared phone never gets them.
 */
const ACCOUNT_SESSION_KEYS = [CREATE_RIDE_DRAFT_KEY, ONBOARDING_NEXT_KEY];

function clearAccountSessionData() {
  for (const key of ACCOUNT_SESSION_KEYS) {
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* private mode / storage blocked: nothing stored */
    }
  }
}

type AuthContextType = {
  session: Session | null;
  user: User | null;
  loading: boolean;
  /** "Abmelden": ends the session on this device only. */
  signOut: () => Promise<void>;
  /**
   * "Auf allen Geräten abmelden" (Mein Konto): ends every session of the
   * account, this one included. Resolves false when it did not work (the
   * person stays signed in and is told so).
   */
  signOutEverywhere: () => Promise<boolean>;
};

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  loading: true,
  signOut: async () => {},
  signOutEverywhere: async () => false,
});

export const useAuth = () => useContext(AuthContext);

/** Must sit inside QueryClientProvider (see App.tsx): it clears the query cache on sign-out. */
export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();
  // Account the tab's leftovers belong to (null while signed out)
  const currentUserId = useRef<string | null>(null);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        const nextUserId = session?.user?.id ?? null;
        // SIGNED_OUT also covers a session that ended on its own (refresh token
        // revoked or expired); the id check covers another account signing in
        // on this tab without signing out first (e.g. an e-mail link)
        const previousUserId = currentUserId.current;
        if (event === "SIGNED_OUT" || (previousUserId && nextUserId && nextUserId !== previousUserId)) {
          clearAccountSessionData();
          // Cached rides, bookings, chats, profile and admin cases of the old
          // account: some keys carry no user id (chat-messages, admin-disputes),
          // so the next account would see them until a refetch. Cleared before
          // the session state changes, so the re-render already fetches fresh.
          queryClient.clear();
        }
        currentUserId.current = nextUserId;
        setSession(session);
        setLoading(false);
      }
    );

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, [queryClient]);

  /**
   * scope "local": this device only (supabase-js would default to "global",
   * which also ends the sessions on every other device); "global": all of them.
   */
  const endSession = async (scope: "local" | "global"): Promise<boolean> => {
    // Before the request: even if signing out fails on a dead connection, the
    // draft is gone. The query cache is cleared by the SIGNED_OUT event above
    // (a failed sign-out keeps the session, and with it the cached data).
    clearAccountSessionData();
    // supabase-js answers a network failure with { error } and keeps the
    // session: say so, or the person (e.g. on a shared phone) walks away
    // believing they are signed out. An error after which the session did
    // end (SIGNED_OUT already handled above) needs no warning. Callers don't
    // await or catch this.
    let failed = false;
    try {
      const { error } = await supabase.auth.signOut({ scope });
      failed = Boolean(error);
    } catch {
      failed = true;
    }
    if (failed && currentUserId.current) {
      toast.error("Abmelden hat nicht geklappt. Bitte prüfe deine Verbindung und versuche es noch einmal.");
      return false;
    }
    return true;
  };

  const signOut = async () => {
    await endSession("local");
  };
  const signOutEverywhere = () => endSession("global");

  return (
    <AuthContext.Provider value={{ session, user: session?.user ?? null, loading, signOut, signOutEverywhere }}>
      {children}
    </AuthContext.Provider>
  );
};
