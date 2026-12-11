import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { ONBOARDING_NEXT_KEY } from "@/lib/api";

/**
 * Per-tab leftovers of the signed-in account (CreateRide's form draft, where
 * Stripe onboarding continues). Removed on sign-out so the next person on a
 * shared phone never gets them.
 */
const ACCOUNT_SESSION_KEYS = ["taxiteilen.createRide.draft", ONBOARDING_NEXT_KEY];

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
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  loading: true,
  signOut: async () => {},
});

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Account the tab's leftovers belong to (null while signed out)
    let currentUserId: string | null = null;
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        const nextUserId = session?.user?.id ?? null;
        // SIGNED_OUT also covers a session that ended on its own (refresh token
        // revoked or expired); the id check covers another account signing in
        // on this tab without signing out first (e.g. an e-mail link)
        if (event === "SIGNED_OUT" || (currentUserId && nextUserId && nextUserId !== currentUserId)) {
          clearAccountSessionData();
        }
        currentUserId = nextUserId;
        setSession(session);
        setLoading(false);
      }
    );

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  const signOut = async () => {
    // Before the request: even if signing out fails on a dead connection, the draft is gone
    clearAccountSessionData();
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider value={{ session, user: session?.user ?? null, loading, signOut }}>
      {children}
    </AuthContext.Provider>
  );
};
