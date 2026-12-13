import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { RideDatabase } from "./ride-schema";

// Reuse the existing client/session; only the v2 query contract differs.
export const rideData = supabase as unknown as SupabaseClient<RideDatabase>;