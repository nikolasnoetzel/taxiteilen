// "Mein Konto" data: the own account (get_my_account), profile updates and
// the phone numbers of a ride's group (get_ride_phones). Both RPCs come from
// migration 20261213100000_account.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { MyAccountRow, MyPaymentRow, ProfileClientUpdate, RidePhoneRow } from "@/integrations/supabase/types";
import { PAYMENTS_PAGE_SIZE } from "@/lib/konto";

export const MY_ACCOUNT_QUERY_KEY = "my-account";

/** The own profile incl. e-mail, phone and settings (not selectable from the table). */
export function useMyAccount() {
  const { user } = useAuth();
  return useQuery({
    queryKey: [MY_ACCOUNT_QUERY_KEY, user?.id],
    enabled: Boolean(user),
    queryFn: async (): Promise<MyAccountRow | null> => {
      const { data, error } = await supabase.rpc("get_my_account");
      if (error) throw error;
      const rows = (Array.isArray(data) ? data : data ? [data] : []) as MyAccountRow[];
      return rows[0] ?? null;
    },
  });
}

/**
 * Updates the own profile row. Only the columns clients may write (column
 * grants): full_name, phone, terms_accepted_at, reminder_emails. A number the
 * database trigger cannot normalise fails with 'invalid_phone'.
 */
export function useUpdateMyProfile() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (patch: ProfileClientUpdate) => {
      if (!user) throw new Error("not_authenticated");
      const { error } = await supabase.from("profiles").update(patch).eq("user_id", user.id);
      if (error) throw error;
      return patch;
    },
    onSuccess: (patch) => {
      // Show the saved values at once; the refetch brings the normalised phone
      queryClient.setQueryData<MyAccountRow | null>([MY_ACCOUNT_QUERY_KEY, user?.id], (old) =>
        old ? { ...old, ...patch } : old,
      );
      void queryClient.invalidateQueries({ queryKey: [MY_ACCOUNT_QUERY_KEY] });
      if ("full_name" in patch) void queryClient.invalidateQueries({ queryKey: ["profile"] });
    },
  });
}

export const MY_PAYMENTS_QUERY_KEY = "my-payments";

/**
 * All own payments that were charged at least once, newest charge first, in
 * pages of PAYMENTS_PAGE_SIZE ("Mehr laden"). Read from payments itself, so
 * abandoned checkouts and cancelled seats do not push older payments out of
 * the list (as a capped list of memberships would).
 */
export function usePaymentHistory() {
  const { user } = useAuth();
  return useInfiniteQuery({
    queryKey: [MY_PAYMENTS_QUERY_KEY, user?.id],
    enabled: Boolean(user),
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<MyPaymentRow[]> => {
      const from = pageParam * PAYMENTS_PAGE_SIZE;
      const { data, error } = await supabase
        .from("payments")
        .select(
          "id, status, amount_cents, paid_at, refunded_at, created_at, memberships(status), ride_groups(id, route_id, direction, departure_at)",
        )
        .eq("user_id", user!.id)
        .not("status", "in", "(requires_payment,failed)")
        .order("paid_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, from + PAYMENTS_PAGE_SIZE - 1);
      if (error) throw error;
      return (data ?? []) as unknown as MyPaymentRow[];
    },
    getNextPageParam: (lastPage, pages) => (lastPage.length === PAYMENTS_PAGE_SIZE ? pages.length : undefined),
  });
}

/**
 * Phone numbers of the other confirmed members of a ride. The RPC is the gate
 * (confirmed member, 24 h before to 6 h after departure); `enabled` only
 * saves the request when the page already knows the answer is empty. Under
 * ["ride-detail", id], so every refresh of the ride refreshes it too. A
 * failure shows no numbers rather than an error.
 */
export function useRidePhones(groupId: string | undefined, enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["ride-detail", groupId, "phones", user?.id],
    enabled: Boolean(user && groupId && enabled),
    queryFn: async (): Promise<RidePhoneRow[]> => {
      const { data, error } = await supabase.rpc("get_ride_phones", { p_group: groupId! });
      if (error) {
        console.warn("get_ride_phones failed", error.message);
        return [];
      }
      return (data ?? []) as RidePhoneRow[];
    },
  });
}
