import { useQuery } from "@tanstack/react-query";
import { rideData as supabase } from "@/lib/ride-data";
import { useAuth } from "@/contexts/AuthContext";
import type { ProfileRow } from "@/lib/ride-schema";

export function useProfile() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["profile", user?.id],
    enabled: !!user,
    queryFn: async (): Promise<ProfileRow> => {
      if (!user) throw new Error("Nicht eingeloggt");
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("user_id", user.id)
        .single();
      if (error) throw error;
      return data;
    },
  });
}
