import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { api, openPendingTab, rememberOnboardingReturn } from "@/lib/api";

/**
 * Stripe Connect status and the two actions around it (Dashboard and Mein
 * Konto → Auszahlungen): set up payouts, or open the Stripe Express dashboard.
 * `returnPath` is where StripeOnboarding continues after Stripe sends the
 * person back.
 */
export function useConnectPayouts(returnPath: string) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  // isPending (not isLoading): also true while auth is still resolving and the
  // query is disabled, so "Einrichten" never flashes for an onboarded user
  const { data: status, isPending: loading } = useQuery({
    queryKey: ["connect-status", user?.id],
    enabled: Boolean(user),
    queryFn: api.connectStatus,
  });

  /** Not set up yet: Stripe onboarding runs in this tab. */
  const startOnboarding = async () => {
    setBusy(true);
    try {
      const res = await api.connectOnboarding();
      if (res.url) {
        rememberOnboardingReturn(returnPath);
        window.location.href = res.url;
      } else {
        toast.success("Zahlungsempfang ist bereits eingerichtet.");
        queryClient.invalidateQueries({ queryKey: ["connect-status"] });
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Stripe Express dashboard in a new tab. Safari/iOS only allows window.open
   * inside the tap itself, not after the awaited login-link request — so the
   * tab opens right away and is pointed at Stripe once the link is there.
   */
  const openPayouts = async () => {
    const tab = openPendingTab();
    setBusy(true);
    try {
      const res = await api.connectOnboarding();
      if (res.dashboard_url) {
        if (!tab) {
          // Popup blocked: open Stripe in this tab instead
          window.location.href = res.dashboard_url;
        } else if (!tab.closed) {
          tab.location.href = res.dashboard_url;
        }
      } else if (res.url) {
        // The account needs attention again: onboarding continues in this tab
        tab?.close();
        rememberOnboardingReturn(returnPath);
        window.location.href = res.url;
      } else {
        tab?.close();
        toast.error("Die Auszahlungsübersicht ist gerade nicht erreichbar. Bitte versuch es gleich noch einmal.");
      }
    } catch (err) {
      tab?.close();
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return { status, loading, busy, startOnboarding, openPayouts };
}
