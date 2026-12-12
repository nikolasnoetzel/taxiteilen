import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { PROFILE_CLIENT_COLUMNS, type ProfileClientRow } from "@/integrations/supabase/types";

/**
 * The own profile row, limited to the columns clients may select (column
 * grants, migration 20261213100000_account; select("*") is refused). Phone,
 * e-mail and notification settings come from get_my_account().
 */
export function useProfile() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["profile", user?.id],
    enabled: !!user,
    queryFn: async (): Promise<ProfileClientRow> => {
      const { data, error } = await supabase
        .from("profiles")
        .select(PROFILE_CLIENT_COLUMNS)
        .eq("user_id", user!.id)
        .single();
      if (error) throw error;
      return data as ProfileClientRow;
    },
  });
}
