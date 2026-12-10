// Ist die automatische Flugüberwachung aktiv (FLIGHT_API_KEY im Vault)?
// Ohne Schlüssel läuft cron-flight-status ins Leere — dann darf die App keine
// Verspätungs-Mails versprechen. Jeder Fehler (z. B. Migration noch nicht
// eingespielt) zählt als "aus".
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export const FLIGHT_MONITORING_QUERY_KEY = ["flight-monitoring"] as const;

// Die generierten Typen kennen die RPC (noch) nicht.
type MonitoringRpc = (fn: "flight_monitoring_enabled") => PromiseLike<{ data: unknown; error: unknown }>;

/** Mit `enabled = false` (nichts hängt davon ab) entfällt die Abfrage; Ergebnis dann "aus", solange nichts im Cache liegt. */
export function useFlightMonitoring(enabled = true): boolean {
  const { data } = useQuery({
    queryKey: FLIGHT_MONITORING_QUERY_KEY,
    enabled,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: async (): Promise<boolean> => {
      try {
        const rpc = supabase.rpc.bind(supabase) as unknown as MonitoringRpc;
        const { data, error } = await rpc("flight_monitoring_enabled");
        if (error) return false;
        return data === true;
      } catch {
        return false;
      }
    },
  });
  return data ?? false;
}
