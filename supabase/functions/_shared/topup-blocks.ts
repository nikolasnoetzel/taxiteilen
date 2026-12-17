// D2.D5 blocks: an open Nachzahlung of a rider stops new bookings, new rides
// and takeovers (only action_required and defaulted: a scheduled or
// processing top-up is not the rider's fault, amendment 14). Account deletion
// counts every open state (account.ts deletionBlockers).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { ApiError } from "./http.ts";

export const TOPUP_OPEN_MESSAGE = "Für eine frühere Fahrt ist noch eine Nachzahlung offen. Bitte bezahl sie zuerst.";

/** 409 topup_open (with the oldest open top-up's id) when the user owes a top-up. */
export async function requireNoOpenTopup(admin: SupabaseClient, userId: string): Promise<void> {
  const { data, error } = await admin
    .from("settlement_topups")
    .select("id")
    .eq("user_id", userId)
    .in("status", ["action_required", "defaulted"])
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) {
    // The table exists only after the democratic migration: before it, nothing can be open.
    if ((error as { code?: string }).code === "42P01") return;
    console.error("open top-up lookup failed", { error: error.message });
    throw new ApiError("internal", 500, "Etwas ist schiefgelaufen. Bitte versuche es erneut.");
  }
  const oldest = ((data ?? []) as Array<{ id: string }>)[0];
  if (oldest) throw new ApiError("topup_open", 409, TOPUP_OPEN_MESSAGE, { topup_id: oldest.id });
}
