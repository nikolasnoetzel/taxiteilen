// Data for receipt rides (spec F). Every query here is either gated by the
// global switch or by the ride's settlement_model, so fixed-price pages make
// no extra request except the one cached config read.
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import {
  SETTLEMENT_BUFFER_PCT,
  SETTLEMENT_RULES_VERSION,
  TERMS_VERSION_RECEIPT,
  TOPUP_MAX_PCT,
  TOPUP_MIN_CENTS,
  rulesVersionOf,
  type RulesVersion,
} from "@/lib/settlement";
import type { MyTopupView, RideSettlementView, SettlementActionRow } from "@/integrations/supabase/types";
import type { SettlementExtra } from "@/lib/settlement-view";

export interface SettlementPublicConfig {
  receiptModelEnabled: boolean;
  termsVersion: string;
  /** D2: terms a NEW ride gets (frozen per ride at create) */
  bufferPct: number;
  topupMaxPct: number;
  topupMinCents: number;
  rulesVersion: RulesVersion;
  /** D2 owner question: TaxiTeilen advances an unpaid top-up to the initiator ("bis zu") */
  topupAdvanceEnabled: boolean;
}

const OFF: SettlementPublicConfig = {
  receiptModelEnabled: false,
  termsVersion: TERMS_VERSION_RECEIPT,
  bufferPct: SETTLEMENT_BUFFER_PCT,
  topupMaxPct: TOPUP_MAX_PCT,
  topupMinCents: TOPUP_MIN_CENTS,
  rulesVersion: SETTLEMENT_RULES_VERSION,
  // Never promise an advance the server has not confirmed.
  topupAdvanceEnabled: false,
};

function intOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : fallback;
}

// The two RPCs of 20261215120000_settlement_frontend.sql are not in the
// generated types yet; call them through a narrow untyped handle.
type LooseRpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc: LooseRpc = (fn, args) => (supabase.rpc as unknown as LooseRpc).call(supabase, fn, args);

/**
 * Global switch (settlement_config.receipt_model_enabled) and the receipt
 * terms version. Anything but an explicit true means off, so a missing
 * function or a failed request keeps today's behaviour.
 */
export function useSettlementConfig(enabled = true) {
  return useQuery({
    queryKey: ["settlement-public-config"],
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async (): Promise<SettlementPublicConfig> => {
      try {
        const { data, error } = await rpc("get_settlement_public_config");
        if (error || !data || typeof data !== "object") return OFF;
        const d = data as Record<string, unknown>;
        return {
          receiptModelEnabled: d.receipt_model_enabled === true,
          termsVersion: typeof d.terms_version_receipt === "string" && d.terms_version_receipt ? d.terms_version_receipt : TERMS_VERSION_RECEIPT,
          bufferPct: intOr(d.buffer_pct, OFF.bufferPct),
          topupMaxPct: intOr(d.topup_max_pct, OFF.topupMaxPct),
          topupMinCents: intOr(d.topup_min_cents, OFF.topupMinCents),
          rulesVersion: d.settlement_rules_version == null ? OFF.rulesVersion : rulesVersionOf(d.settlement_rules_version),
          topupAdvanceEnabled: d.topup_default_advance_enabled === true,
        };
      } catch {
        return OFF;
      }
    },
  });
}

/** Has the signed-in user accepted this terms version (terms_acceptances row)? */
export function useTermsAccepted(version: string | undefined, enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["terms-accepted", user?.id, version],
    enabled: Boolean(user && version && enabled),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("terms_acceptances")
        .select("version")
        .eq("user_id", user!.id)
        .eq("version", version!)
        .maybeSingle();
      if (error) throw error;
      return Boolean(data);
    },
  });
}

const LIVE_STATUSES = new Set(["awaiting_receipt", "extracting", "in_review", "escalated", "resubmit_requested", "no_receipt_hold", "approved", "executing"]);

/** get_ride_settlement for a receipt ride; polls every 30 s while the settlement moves. */
export function useRideSettlement(groupId: string | undefined, isReceipt: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["ride-settlement", groupId, user?.id],
    enabled: Boolean(groupId && user && isReceipt),
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      const v = query.state.data as RideSettlementView | null | undefined;
      return v && v.model === "receipt" && v.status && LIVE_STATUSES.has(v.status) ? 30_000 : false;
    },
    queryFn: async (): Promise<RideSettlementView | null> => {
      const { data, error } = await supabase.rpc("get_ride_settlement", { p_group: groupId! });
      if (error) throw error;
      return (data ?? null) as RideSettlementView | null;
    },
  });
}

/** Deadlines and open objections the main view does not carry (F.5/F.6). */
export function useRideSettlementExtra(groupId: string | undefined, isReceipt: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["ride-settlement-extra", groupId, user?.id],
    enabled: Boolean(groupId && user && isReceipt),
    refetchOnWindowFocus: true,
    retry: false,
    queryFn: async (): Promise<SettlementExtra | null> => {
      try {
        const { data, error } = await rpc("get_ride_settlement_extra", { p_group: groupId! });
        if (error || !data || typeof data !== "object") return null;
        return data as SettlementExtra;
      } catch {
        return null;
      }
    },
  });
}

/** Dashboard "Zu erledigen" and chips (F.8): one RPC for all rides. */
export function useSettlementActions(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["settlement-actions", user?.id],
    enabled: Boolean(user && enabled),
    retry: false,
    queryFn: async (): Promise<SettlementActionRow[]> => {
      const { data, error } = await supabase.rpc("get_my_settlement_actions");
      if (error) return [];
      return (data ?? []) as SettlementActionRow[];
    },
  });
}

/**
 * D2: one Nachbelastung of the signed-in user (get_my_topup). null when it
 * does not exist or belongs to someone else.
 */
export function useMyTopup(topupId: string | undefined, opts: { refetchMs?: number | false } = {}) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["my-topup", topupId, user?.id],
    enabled: Boolean(topupId && user),
    refetchInterval: opts.refetchMs ?? false,
    queryFn: async (): Promise<MyTopupView | null> => {
      const { data, error } = await rpc("get_my_topup", { p_topup: topupId });
      if (error) throw new Error(error.message);
      return data && typeof data === "object" ? (data as MyTopupView) : null;
    },
  });
}
