// Application v2 contract from 20260707100000_v2_rebuild.sql.
// Keep this separate from Cloud's automatically generated schema.
import type { Database as CloudDatabase } from "@/integrations/supabase/types";

export type RideDirection = "to_hub" | "from_hub";
export type ProfileRow = CloudDatabase["public"]["Tables"]["profiles"]["Row"] & {
  blocked_at: string | null;
  is_admin: boolean;
};
export type ChatMessageRow = CloudDatabase["public"]["Tables"]["chat_messages"]["Row"];
export type HubRow = { id: string; code: string; name: string; city_name: string; active: boolean; created_at: string };
export type CityRow = { id: string; slug: string; name: string; active: boolean; created_at: string };
export type RouteRow = {
  id: string; hub_id: string; city_id: string; fixed_price_cents: number;
  duration_min: number; distance_km: number | null; active: boolean; created_at: string;
};
export type TaxiCompanyRow = {
  id: string; city_id: string; name: string; phone: string;
  description: string | null; active: boolean; created_at: string;
};
export type RideGroupRow = {
  id: string; route_id: string; direction: RideDirection; departure_at: string;
  meeting_point: string | null; seats_total: number; seat_price_cents: number;
  initiator_id: string; status: string; cancel_reason: string | null;
  takeover_deadline: string | null; locked_at: string | null; payout_due_at: string;
  created_at: string; updated_at: string;
};
export type MembershipRow = {
  id: string; ride_group_id: string; user_id: string; role: "initiator" | "rider";
  num_persons: number; status: string; pending_expires_at: string | null;
  joined_at: string; cancelled_at: string | null;
};
export type PaymentRow = {
  id: string; membership_id: string; ride_group_id: string; user_id: string;
  stripe_checkout_session_id: string | null; stripe_payment_intent_id: string | null;
  stripe_charge_id: string | null; share_cents: number; fee_cents: number;
  amount_cents: number; currency: string; status: string; stripe_refund_id: string | null;
  paid_at: string | null; refunded_at: string | null; created_at: string; updated_at: string;
};

type Relation<Name extends string, Column extends string, Target extends string, One extends boolean = false> = {
  foreignKeyName: Name; columns: [Column]; isOneToOne: One;
  referencedRelation: Target; referencedColumns: ["id"];
};
type Table<Row, Required extends keyof Row, Relationships extends unknown[] = []> = {
  Row: Row; Insert: Pick<Row, Required> & Partial<Omit<Row, Required>>;
  Update: Partial<Row>; Relationships: Relationships;
};

export type RideDatabase = Omit<CloudDatabase, "public"> & {
  public: Omit<CloudDatabase["public"], "Tables"> & {
    Tables: Omit<CloudDatabase["public"]["Tables"], "profiles" | "ride_groups" | "payments"> & {
      profiles: Table<ProfileRow, "user_id">;
      hubs: Table<HubRow, "code" | "name" | "city_name">;
      cities: Table<CityRow, "slug" | "name">;
      routes: Table<RouteRow, "hub_id" | "city_id" | "fixed_price_cents" | "duration_min", [
        Relation<"routes_hub_id_fkey", "hub_id", "hubs">,
        Relation<"routes_city_id_fkey", "city_id", "cities">
      ]>;
      taxi_companies: Table<TaxiCompanyRow, "city_id" | "name" | "phone", [
        Relation<"taxi_companies_city_id_fkey", "city_id", "cities">
      ]>;
      route_taxi_companies: Table<{ route_id: string; taxi_company_id: string; priority: number }, "route_id" | "taxi_company_id", [
        Relation<"route_taxi_companies_route_id_fkey", "route_id", "routes">,
        Relation<"route_taxi_companies_taxi_company_id_fkey", "taxi_company_id", "taxi_companies">
      ]>;
      ride_groups: Table<RideGroupRow, "route_id" | "direction" | "departure_at" | "seat_price_cents" | "initiator_id" | "payout_due_at", [
        Relation<"ride_groups_route_id_fkey", "route_id", "routes">
      ]>;
      memberships: Table<MembershipRow, "ride_group_id" | "user_id" | "role", [
        Relation<"memberships_ride_group_id_fkey", "ride_group_id", "ride_groups">
      ]>;
      payments: Table<PaymentRow, "membership_id" | "ride_group_id" | "user_id" | "share_cents" | "fee_cents" | "amount_cents", [
        Relation<"payments_membership_id_fkey", "membership_id", "memberships", true>,
        Relation<"payments_ride_group_id_fkey", "ride_group_id", "ride_groups">
      ]>;
    };
  };
};