import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plane } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { formatTime } from "@/lib/format";
import { FLIGHT_MONITORING_QUERY_KEY, useFlightMonitoring } from "@/hooks/use-flight-monitoring";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface FlightFields {
  flight_number?: string | null;
  flight_scheduled_at?: string | null;
  flight_estimated_at?: string | null;
  flight_status?: string | null;
}

/** Delay in minutes from the last flight check, or null if unknown. */
export function flightDelayMinutes(f: FlightFields): number | null {
  if (!f.flight_scheduled_at || !f.flight_estimated_at) return null;
  return Math.round((Date.parse(f.flight_estimated_at) - Date.parse(f.flight_scheduled_at)) / 60_000);
}

/**
 * Compact one-liner for the participant list. Live status only when a check
 * has delivered data; "wird beobachtet" only while monitoring is actually on
 * (FLIGHT_API_KEY configured) — otherwise just the flight number.
 */
export function FlightLine({ flight }: { flight: FlightFields }) {
  const monitoring = useFlightMonitoring(Boolean(flight.flight_number));
  if (!flight.flight_number) return null;
  const delay = flightDelayMinutes(flight);
  const cancelled = flight.flight_status?.includes("cancel");
  let label: string | null = monitoring ? "wird beobachtet" : null;
  let tone = "text-muted-foreground";
  if (cancelled) {
    label = "annulliert";
    tone = "text-destructive font-semibold";
  } else if (delay !== null && delay >= 15) {
    label = `+${delay} Min. · Landung ${formatTime(flight.flight_estimated_at!)}`;
    tone = "text-destructive font-semibold";
  } else if (flight.flight_estimated_at) {
    label = `pünktlich · Landung ${formatTime(flight.flight_estimated_at)}`;
  } else if (flight.flight_status === "not_found") {
    label = "Flug nicht gefunden";
  }
  return (
    <span className={`mt-0.5 flex items-start gap-1.5 text-xs ${tone}`}>
      <Plane className="mt-0.5 h-3 w-3 shrink-0" />
      <span className="min-w-0 break-words">
        {label ? `${flight.flight_number} · ${label}` : `Flug ${flight.flight_number}`}
      </span>
    </span>
  );
}

/** set-flight also reports whether delay alerts actually go out (FLIGHT_API_KEY set). */
type SetFlightResult = Awaited<ReturnType<typeof api.setFlight>> & { monitoring?: boolean };

/**
 * Lets a member of an airport pickup register their own flight. Promises
 * automatic delay alerts only while monitoring is on; the flag from the last
 * save wins over the (cached) RPC flag.
 */
export function MyFlightCard({ groupId, current, className }: { groupId: string; current: string | null; className?: string }) {
  const [value, setValue] = useState(current ?? "");
  const [saving, setSaving] = useState(false);
  const [savedMonitoring, setSavedMonitoring] = useState<boolean | null>(null);
  const queryClient = useQueryClient();
  const rpcMonitoring = useFlightMonitoring();
  const monitoring = savedMonitoring ?? rpcMonitoring;

  const save = async (flight: string | null) => {
    setSaving(true);
    try {
      const res: SetFlightResult = await api.setFlight(groupId, flight);
      let active = monitoring;
      if (typeof res.monitoring === "boolean") {
        active = res.monitoring;
        setSavedMonitoring(res.monitoring);
        queryClient.setQueryData(FLIGHT_MONITORING_QUERY_KEY, res.monitoring);
      }
      setValue(res.flight_number ?? "");
      toast.success(
        !res.flight_number
          ? "Flugnummer entfernt."
          : active
            ? `Flug ${res.flight_number} gespeichert — wir sagen der Gruppe Bescheid, falls er sich verspätet.`
            : "Flugnummer gespeichert. Deine Mitfahrer sehen sie. Falls du dich verspätest, sag im Chat Bescheid.",
      );
      queryClient.invalidateQueries({ queryKey: ["ride-detail", groupId] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={className}>
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Plane className="h-4 w-4" /> Dein Flug
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {monitoring
          ? "Optional: Mit deiner Flugnummer informieren wir die Gruppe automatisch per E-Mail, wenn du später landest."
          : "Optional: Deine Mitfahrer sehen deine Flugnummer. Falls du dich verspätest, sag im Chat Bescheid."}
      </p>
      <form
        className="mt-4 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          save(value.trim() || null);
        }}
      >
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value.toUpperCase())}
          placeholder="z. B. LH2042"
          maxLength={10}
          aria-label="Flugnummer"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          className="h-11 uppercase sm:h-10"
        />
        <Button
          type="submit"
          className="w-full sm:w-auto"
          disabled={saving || (value.trim() || null) === (current ?? null)}
        >
          Speichern
        </Button>
      </form>
      {current && (
        <button
          type="button"
          className="mt-0.5 py-3 text-xs font-medium text-muted-foreground underline-offset-4 hover:underline sm:mt-2 sm:py-0"
          onClick={() => save(null)}
          disabled={saving}
        >
          Flugnummer entfernen
        </button>
      )}
    </div>
  );
}
