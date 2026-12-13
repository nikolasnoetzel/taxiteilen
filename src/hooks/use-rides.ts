// v2 ride data: search open rides, load one ride with members, my rides.
import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { berlinDayRange } from "@/lib/format";
import { isUuid } from "@/lib/ride-params";
import type {
  MembershipRow,
  PaymentRow,
  RideDirection,
  RideFlightRow,
  RideGroupRow,
} from "@/integrations/supabase/types";

/**
 * Membership columns clients may read. The flight_* columns are private to
 * the group (column grants, migration 20261210130000_flight_privacy) — they
 * come from the get_ride_flights RPC. Never select("*") on memberships:
 * PostgREST would need the revoked columns and the request fails.
 */
const MEMBERSHIP_COLUMNS =
  "id, ride_group_id, user_id, role, num_persons, status, pending_expires_at, joined_at, cancelled_at" as const;

type FlightColumn =
  | "flight_number"
  | "flight_scheduled_at"
  | "flight_estimated_at"
  | "flight_status"
  | "flight_checked_at";

/** A membership as clients can read it from the table (no flight data). */
export type MembershipPublicRow = Omit<MembershipRow, FlightColumn>;

/** Fills the flight fields from get_ride_flights (null where the viewer may not see them). */
function withFlight(m: MembershipPublicRow, flights: Map<string, RideFlightRow>): MembershipRow {
  const f = flights.get(m.id);
  return {
    ...m,
    flight_number: f?.flight_number ?? null,
    flight_scheduled_at: f?.flight_scheduled_at ?? null,
    flight_estimated_at: f?.flight_estimated_at ?? null,
    flight_status: f?.flight_status ?? null,
    flight_checked_at: f?.flight_checked_at ?? null,
  };
}

/**
 * React Query retries a failed query three times (about 7 s of backoff). Worth
 * it for a dropped connection, not for a request PostgREST rejects as such:
 * SQLSTATE class 22 (bad input, e.g. a malformed uuid) or 42 (syntax, missing
 * permission) fails the same way every time and only delays the error state.
 */
export function retryTransient(failureCount: number, error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^(22|42)/.test(code)) return false;
  return failureCount < 3;
}

export interface RideSearchParams {
  routeId?: string;
  direction?: RideDirection;
  date?: string; // YYYY-MM-DD (Europe/Berlin day)
}

export interface RideGroupWithSeats extends RideGroupRow {
  seats_taken: number;
  members_count: number;
}

function withSeatCounts(
  groups: (RideGroupRow & { memberships: Pick<MembershipRow, "num_persons" | "status">[] })[]
): RideGroupWithSeats[] {
  return groups.map((g) => {
    const live = (g.memberships ?? []).filter((m) =>
      ["active", "pending_payment"].includes(m.status)
    );
    const { memberships: _m, ...group } = g;
    return {
      ...group,
      seats_taken: live.reduce((sum, m) => sum + m.num_persons, 0),
      members_count: live.length,
    };
  });
}

export function useRideSearch(params: RideSearchParams) {
  return useQuery({
    queryKey: ["ride-search", params],
    retry: retryTransient,
    queryFn: async (): Promise<RideGroupWithSeats[]> => {
      let query = supabase
        .from("ride_groups")
        .select("*, memberships(num_persons, status)")
        .in("status", ["open", "locked"])
        .gt("departure_at", new Date(Date.now() + 60 * 60_000).toISOString())
        .order("departure_at")
        .limit(50);
      if (params.routeId) query = query.eq("route_id", params.routeId);
      if (params.direction) query = query.eq("direction", params.direction);
      if (params.date) {
        // A search day always means the German calendar day
        const { start, end } = berlinDayRange(params.date);
        query = query.gte("departure_at", start).lt("departure_at", end);
      }
      const { data, error } = await query;
      if (error) throw error;
      return withSeatCounts(
        (data ?? []) as unknown as (RideGroupRow & {
          memberships: Pick<MembershipRow, "num_persons" | "status">[];
        })[]
      );
    },
  });
}

export interface RideMember extends MembershipRow {
  profile: { full_name: string | null } | null;
}

export interface RideDetail {
  group: RideGroupRow;
  members: RideMember[];
  seatsTaken: number;
  myMembership: MembershipRow | null;
  myPayment: PaymentRow | null;
  /** Initiator only: sum of rider shares owed/paid out to them (paid, retained, transferred). */
  payoutCents: number | null;
}

export function useRideDetail(groupId: string | undefined) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  // A malformed id cannot be a ride: no request (it would only come back as
  // a 400), the page shows "not found" right away.
  const validId = isUuid(groupId) ? groupId : undefined;

  const query = useQuery({
    queryKey: ["ride-detail", groupId, user?.id],
    enabled: Boolean(validId),
    retry: retryTransient,
    queryFn: async (): Promise<RideDetail | null> => {
      const { data: group, error } = await supabase
        .from("ride_groups")
        .select("*")
        .eq("id", groupId!)
        .maybeSingle();
      if (error) throw error;
      if (!group) return null;

      const { data: members, error: membersError } = await supabase
        .from("memberships")
        .select(MEMBERSHIP_COLUMNS)
        .eq("ride_group_id", groupId!)
        .in("status", ["active", "pending_payment"])
        .order("joined_at");
      if (membersError) throw membersError;

      // Profile names are visible to co-members via RLS; fall back gracefully.
      // Flight data: co-members' flights only for active members (incl. the
      // initiator), otherwise just the viewer's own; nothing for visitors.
      const userIds = (members ?? []).map((m) => m.user_id);
      const [{ data: profiles }, { data: flightRows }] = await Promise.all([
        userIds.length
          ? supabase.from("profiles").select("user_id, full_name").in("user_id", userIds)
          : Promise.resolve({ data: [] as { user_id: string; full_name: string | null }[] }),
        user
          ? supabase.rpc("get_ride_flights", { p_group: groupId! })
          : Promise.resolve({ data: [] as RideFlightRow[] }),
      ]);
      const nameMap = new Map((profiles ?? []).map((p) => [p.user_id, p.full_name]));
      const flights = new Map((flightRows ?? []).map((f) => [f.membership_id, f]));

      const enriched: RideMember[] = (members ?? []).map((m) => ({
        ...withFlight(m, flights),
        profile: { full_name: nameMap.get(m.user_id) ?? null },
      }));

      let myMembership: MembershipRow | null = null;
      let myPayment: PaymentRow | null = null;
      if (user) {
        const live = (members ?? []).find((m) => m.user_id === user.id);
        myMembership = live ? withFlight(live, flights) : null;
        if (!myMembership) {
          // May exist with a cancelled/no_show status (not in the list above)
          const { data: mine, error: mineError } = await supabase
            .from("memberships")
            .select(MEMBERSHIP_COLUMNS)
            .eq("ride_group_id", groupId!)
            .eq("user_id", user.id)
            .order("joined_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (mineError) throw mineError;
          myMembership = mine ? withFlight(mine, flights) : null;
        }
        if (myMembership) {
          // A failed read must not show a paid seat as unpaid (money texts).
          const { data: payment, error: paymentError } = await supabase
            .from("payments")
            .select("*")
            .eq("membership_id", myMembership.id)
            .maybeSingle();
          if (paymentError) throw paymentError;
          myPayment = payment ?? null;
        }
      }

      const seatsTaken = enriched
        .filter((m) => ["active", "pending_payment"].includes(m.status))
        .reduce((sum, m) => sum + m.num_persons, 0);

      let payoutCents: number | null = null;
      if (user && group.initiator_id === user.id) {
        // RLS: initiators may read their group's payment rows.
        const { data: groupPayments, error: groupPaymentsError } = await supabase
          .from("payments")
          .select("share_cents, status")
          .eq("ride_group_id", groupId!)
          .in("status", ["paid", "retained", "transferred", "transfer_failed"]);
        if (groupPaymentsError) throw groupPaymentsError;
        payoutCents = (groupPayments ?? []).reduce((sum, p) => sum + p.share_cents, 0);
      }

      return { group, members: enriched, seatsTaken, myMembership, myPayment, payoutCents };
    },
  });

  // Live updates: reload on membership/group changes
  useEffect(() => {
    if (!validId) return;
    const channel = supabase
      .channel(`ride-${validId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "memberships", filter: `ride_group_id=eq.${validId}` },
        () => queryClient.invalidateQueries({ queryKey: ["ride-detail", validId] })
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "ride_groups", filter: `id=eq.${validId}` },
        () => queryClient.invalidateQueries({ queryKey: ["ride-detail", validId] })
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [validId, queryClient]);

  return query;
}

export interface MyRide {
  membership: MembershipPublicRow;
  group: RideGroupRow;
  payment: PaymentRow | null;
}

export function useMyRides() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["my-rides", user?.id],
    enabled: Boolean(user),
    queryFn: async (): Promise<MyRide[]> => {
      const { data: memberships, error } = await supabase
        .from("memberships")
        .select(`${MEMBERSHIP_COLUMNS}, ride_groups(*), payments(*)`)
        .eq("user_id", user!.id)
        .order("joined_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return (memberships ?? [])
        .map((m) => {
          const { ride_groups, payments, ...membership } = m as unknown as MembershipPublicRow & {
            ride_groups: RideGroupRow;
            payments: PaymentRow | PaymentRow[] | null;
          };
          return {
            membership,
            group: ride_groups,
            payment: Array.isArray(payments) ? payments[0] ?? null : payments,
          };
        })
        .filter((r) => r.group);
    },
  });
}
