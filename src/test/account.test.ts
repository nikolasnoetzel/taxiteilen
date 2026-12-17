// "Mein Konto" rules (supabase/functions/_shared/account.ts) and the places
// that must stay in sync with them: the migration (phone window, column
// grants), the e-mail opt-out in enqueueEmail and the labels at every call site.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  DELETED_USER_METADATA,
  deletedAccountEmail,
  DELETION_BLOCKER_MESSAGES,
  deletionBlockers,
  type DeletionInput,
  deletionRefusalMessage,
  disputeRideIds,
  emailChangeCodeMessage,
  EMAIL_CHANGE_CODE_LENGTH,
  generateNumericCode,
  isOptionalMail,
  mailLabelClass,
  maskEmail,
  normalizeEmailChangeCode,
  normalizePhone,
  OPTIONAL_MAIL_LABELS,
  PHONE_VISIBLE_HOURS_AFTER,
  PHONE_VISIBLE_HOURS_BEFORE,
  phoneVisibility,
  phoneWindow,
  refundStillDue,
  SETTLEMENT_REFUND_FINAL,
  REPORT_WINDOW_HOURS,
  shouldSendMail,
  signupUserMetadata,
  TRANSACTIONAL_MAIL_LABELS,
} from "../../supabase/functions/_shared/account";
import { PAYOUT_DELAY_HOURS } from "../../supabase/functions/_shared/policy";
import { PROFILE_CLIENT_COLUMNS } from "@/integrations/supabase/types";
import { FakeDb } from "./fakes";
import { scanMailCalls } from "./mail-label-scan";

const ROOT = join(__dirname, "../..");
const MIGRATION = readFileSync(join(ROOT, "supabase/migrations/20261213100000_account.sql"), "utf8");

describe("normalizePhone", () => {
  it.each([
    ["0171 1234567", "+491711234567"],
    ["0171-123 45 67", "+491711234567"],
    ["0171/1234567", "+491711234567"],
    ["(0171) 1234567", "+491711234567"],
    ["+49 171 1234567", "+491711234567"],
    ["+49 (0)171 1234567", "+491711234567"],
    ["+49 0171 1234567", "+491711234567"],
    ["0049 171 1234567", "+491711234567"],
    ["  +43 664 1234567 ", "+436641234567"],
    ["0043 664 1234567", "+436641234567"],
    ["+1 415 555 2671", "+14155552671"],
    ["040 123456", "+4940123456"],
    ["０１７１ 1234567", "+491711234567"], // full-width digits
  ])("%s → %s", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each([
    "",
    "   ",
    "1711234567", // neither 0 nor + nor 00: country unknown
    "+0171 1234567", // country code never starts with 0
    "0171 ABC4567",
    "0171 1234567 ext 12",
    "+49 171",
    "+49 1711234567890123", // more than 15 digits
    "+49+171 1234567",
    "x".repeat(41),
  ])("refuses %j", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it("refuses non-strings", () => {
    expect(normalizePhone(null)).toBeNull();
    expect(normalizePhone(undefined)).toBeNull();
    expect(normalizePhone(1711234567)).toBeNull();
  });

  it("gives every accepted number in E.164 and is idempotent", () => {
    for (const input of ["0171 1234567", "+43 664 1234567", "0049 30 1234567"]) {
      const once = normalizePhone(input)!;
      expect(once).toMatch(/^\+[1-9]\d{7,14}$/);
      expect(normalizePhone(once)).toBe(once);
    }
  });
});

describe("phone visibility window", () => {
  const departure = "2026-07-14T06:30:00.000Z";
  const at = (iso: string) => new Date(iso);
  const member = { departureAt: departure, rideStatus: "locked", viewerStatus: "active" };

  it("opens 24 h before and closes 6 h after departure", () => {
    const { from, until } = phoneWindow(departure);
    expect(from.toISOString()).toBe("2026-07-13T06:30:00.000Z");
    expect(until.toISOString()).toBe("2026-07-14T12:30:00.000Z");
  });

  it("includes both ends of the window", () => {
    expect(phoneVisibility({ ...member, now: at("2026-07-13T06:29:59.999Z") })).toBe("not_yet");
    expect(phoneVisibility({ ...member, now: at("2026-07-13T06:30:00.000Z") })).toBe("visible");
    expect(phoneVisibility({ ...member, now: at("2026-07-14T06:30:00.000Z") })).toBe("visible");
    expect(phoneVisibility({ ...member, now: at("2026-07-14T12:30:00.000Z") })).toBe("visible");
    expect(phoneVisibility({ ...member, now: at("2026-07-14T12:30:00.001Z") })).toBe("over");
  });

  it("is only for confirmed members of a ride that is not cancelled", () => {
    const now = at("2026-07-14T05:00:00.000Z");
    for (const viewerStatus of ["pending_payment", "cancelled_free", "cancelled_late", "no_show", "expired", null, undefined]) {
      expect(phoneVisibility({ ...member, viewerStatus, now })).toBe("not_allowed");
    }
    expect(phoneVisibility({ ...member, rideStatus: "cancelled", now })).toBe("not_allowed");
    for (const rideStatus of ["open", "initiator_needed", "locked", "completed"]) {
      expect(phoneVisibility({ ...member, rideStatus, now })).toBe("visible");
    }
  });

  it("uses the same window and rules as get_ride_phones in the migration", () => {
    expect(MIGRATION).toContain(`g.departure_at - interval '${PHONE_VISIBLE_HOURS_BEFORE} hours'`);
    expect(MIGRATION).toContain(`g.departure_at + interval '${PHONE_VISIBLE_HOURS_AFTER} hours'`);
    const fn = MIGRATION.slice(
      MIGRATION.indexOf("CREATE OR REPLACE FUNCTION public.get_ride_phones"),
      MIGRATION.indexOf("GRANT EXECUTE ON FUNCTION public.get_ride_phones"),
    );
    expect(fn).toContain("SECURITY DEFINER");
    expect(fn).toContain("g.status <> 'cancelled'");
    expect(fn).toMatch(/me\.user_id = auth\.uid\(\)\s+AND me\.status = 'active'/);
    expect(fn).toMatch(/m\.status = 'active'/);
    expect(fn).toContain("m.user_id <> auth.uid()");
    expect(fn).toContain("p.deleted_at IS NULL");
    expect(MIGRATION).toMatch(/REVOKE ALL ON FUNCTION public\.get_ride_phones\(uuid\) FROM PUBLIC, anon;/);
  });
});

describe("profiles column grants", () => {
  const grantList = (re: RegExp) =>
    (MIGRATION.match(re)?.[1] ?? "").split(",").map((c) => c.trim()).filter(Boolean).sort();
  const selectable = grantList(/GRANT SELECT \(([^)]*)\)\s+ON public\.profiles TO authenticated/);
  const updatable = grantList(/GRANT UPDATE \(([^)]*)\)\s+ON public\.profiles TO authenticated/);

  it("never lets clients read phone, e-mail, Stripe ids or settings of anyone", () => {
    expect(selectable.length).toBeGreaterThan(0);
    for (const col of ["phone", "email", "stripe_customer_id", "stripe_connect_account_id", "reminder_emails", "deleted_at"]) {
      expect(selectable).not.toContain(col);
    }
    expect(MIGRATION).toMatch(/REVOKE SELECT ON public\.profiles FROM PUBLIC, anon, authenticated;/);
  });

  it("lets clients update only their safe columns", () => {
    expect(updatable).toEqual(["full_name", "phone", "reminder_emails", "terms_accepted_at"]);
  });

  it("matches the columns the frontend selects", () => {
    const client = PROFILE_CLIENT_COLUMNS.split(",").map((c) => c.trim()).sort();
    expect(client).toEqual(selectable);
  });

  it("does not take the column names another team adds later", () => {
    expect(MIGRATION).not.toMatch(/ADD COLUMN IF NOT EXISTS (payout_bank_fingerprint|objections_suspended_until)\b/);
  });

  it("no client code selects every profile column", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          if (name !== "test") walk(path);
        } else if (/\.(ts|tsx)$/.test(name)) {
          const src = readFileSync(path, "utf8");
          if (/from\("profiles"\)\s*\.select\(\s*(["'`])\*\1/.test(src)) offenders.push(path);
        }
      }
    };
    walk(join(ROOT, "src"));
    expect(offenders).toEqual([]);
  });
});

describe("deletion preconditions", () => {
  const now = new Date("2026-07-20T12:00:00Z");
  const future = "2026-07-25T08:00:00Z";
  const past = "2026-07-19T08:00:00Z"; // 28 h ago: problems can still be reported
  const longAgo = "2026-07-01T08:00:00Z";
  const empty: DeletionInput = { memberships: [], initiatedRides: [], payoutPayments: [], ownPayments: [], openDisputes: 0 };

  it("allows deletion without rides", () => {
    expect(deletionBlockers(empty, now)).toEqual([]);
  });

  it("allows deletion when everything is over", () => {
    expect(deletionBlockers({
      memberships: [
        { status: "active", ride: { status: "completed", departure_at: past } },
        { status: "cancelled_free", ride: { status: "open", departure_at: future } },
        { status: "expired", ride: { status: "open", departure_at: future } },
        { status: "active", ride: { status: "cancelled", departure_at: future } },
        { status: "no_show", ride: { status: "locked", departure_at: past } },
      ],
      initiatedRides: [
        { status: "completed", departure_at: past },
        { status: "cancelled", departure_at: future },
      ],
      payoutPayments: [
        { status: "transferred", ride_status: "completed" },
        { status: "refunded", ride_status: "cancelled" },
        // money of a cancelled ride goes back to the riders, not to the user
        { status: "paid", ride_status: "cancelled" },
      ],
      ownPayments: [
        { status: "transferred", membership_status: "active", membership_role: "rider", ride_status: "completed" },
        { status: "refunded", membership_status: "cancelled_free", membership_role: "rider", ride_status: "open" },
        { status: "retained", membership_status: "no_show", membership_role: "rider", ride_status: "locked" },
      ],
      openDisputes: 0,
    }, now)).toEqual([]);
  });

  it("blocks an upcoming seat, also an unpaid one", () => {
    for (const status of ["active", "pending_payment"]) {
      expect(deletionBlockers({ ...empty, memberships: [{ status, ride: { status: "open", departure_at: future } }] }, now))
        .toEqual(["upcoming_ride"]);
    }
  });

  it("blocks a seat in a departed ride only while problems can still be reported (48 h)", () => {
    expect(REPORT_WINDOW_HOURS).toBe(PAYOUT_DELAY_HOURS);
    const seat = (departure_at: string, payout_due_at?: string) => ({
      ...empty,
      memberships: [{ status: "active", ride: { status: "locked", departure_at, payout_due_at } }],
    });
    expect(deletionBlockers(seat(past), now)).toEqual(["open_membership"]);
    // payout_due_at wins over departure + 48 h
    expect(deletionBlockers(seat(longAgo, "2026-07-21T00:00:00Z"), now)).toEqual(["open_membership"]);
    expect(deletionBlockers(seat("2026-07-18T11:00:00Z"), now)).toEqual([]);
  });

  it("does not keep a rider waiting for an initiator's stuck payout", () => {
    // Initiator never finished Stripe onboarding: the ride stays 'locked' for weeks
    expect(deletionBlockers({
      ...empty,
      memberships: [{ status: "active", ride: { status: "locked", departure_at: longAgo, payout_due_at: "2026-07-03T08:00:00Z" } }],
      ownPayments: [{ status: "paid", membership_status: "active", membership_role: "rider", ride_status: "locked" }],
    }, now)).toEqual([]);
    expect(DELETION_BLOCKER_MESSAGES.open_membership).not.toMatch(/automatisch/);
  });

  it("blocks while a refund of the own payment is still due", () => {
    const own = (status: string, membership_status: string, ride_status = "locked", membership_role = "rider") => ({
      ...empty,
      ownPayments: [{ status, membership_status, membership_role, ride_status }],
    });
    expect(deletionBlockers(own("paid", "cancelled_free"), now)).toEqual(["refund_pending"]);
    expect(deletionBlockers(own("paid", "active", "cancelled"), now)).toEqual(["refund_pending"]);
    expect(deletionBlockers(own("paid", "cancelled_late"), now)).toEqual(["refund_pending"]);
    // takeover initiator: their own payment goes back to them
    expect(deletionBlockers(own("paid", "active", "locked", "initiator"), now)).toEqual(["refund_pending"]);
    // ends in a payout, nothing owed to the user
    expect(deletionBlockers(own("retained", "cancelled_late"), now)).toEqual([]);
    expect(deletionBlockers(own("paid", "no_show"), now)).toEqual([]);
    expect(deletionBlockers(own("refunded", "cancelled_free"), now)).toEqual([]);
    expect(refundStillDue({ status: "requires_payment", membership_status: "expired", membership_role: "rider", ride_status: "open" }))
      .toBe(false);
  });

  it("on a receipt ride, a held seat waits for its buffer refund until the settlement refund is final", () => {
    const own = (membership_status: string, settlement_refund_status: string | null, status = "paid", settlement_model = "receipt") => ({
      ...empty,
      ownPayments: [{ status, membership_status, membership_role: "rider", ride_status: "locked", settlement_model, settlement_refund_status }],
    });
    // T0 + 49 h, receipt not yet settled: the rider is still owed the buffer
    for (const seat of ["active", "no_show"]) {
      for (const refund of [null, "pending", "failed", "canceled", "blocked_chargeback"]) {
        expect(deletionBlockers(own(seat, refund), now), `${seat}/${refund}`).toEqual(["refund_pending"]);
      }
      for (const refund of SETTLEMENT_REFUND_FINAL) expect(deletionBlockers(own(seat, refund), now)).toEqual([]);
    }
    expect(deletionBlockers(own("cancelled_late", null, "retained"), now)).toEqual(["refund_pending"]);
    expect(deletionBlockers(own("cancelled_late", "succeeded", "retained"), now)).toEqual([]);
    // fixed rides: unchanged (nothing owed to an active or no-show seat)
    expect(deletionBlockers(own("active", null, "paid", "fixed"), now)).toEqual([]);
    expect(deletionBlockers({
      ...empty,
      ownPayments: [{ status: "paid", membership_status: "active", membership_role: "rider", ride_status: "locked" }],
    }, now)).toEqual([]);
    // money that already left the platform is not held any more
    expect(deletionBlockers(own("active", null, "transferred"), now)).toEqual([]);
  });

  it("blocks while a receipt ride is not settled or an objection is open", () => {
    expect(deletionBlockers({ ...empty, openSettlements: 1 }, now)).toEqual(["settlement_pending"]);
    expect(deletionBlockers({ ...empty, openObjections: 1 }, now)).toEqual(["settlement_pending"]);
    expect(deletionBlockers({ ...empty, openSettlements: 0, openObjections: 0 }, now)).toEqual([]);
    expect(DELETION_BLOCKER_MESSAGES.settlement_pending).toMatch(/Taxibeleg/);
  });

  it("an active rider at T0+49h on an unsettled receipt ride is blocked (review repro)", () => {
    const departure = "2026-07-18T11:00:00Z"; // 49 h before `now`
    const payoutDue = "2026-07-20T11:00:00Z"; // T0 + 48 h, as create-ride sets it
    const input: DeletionInput = {
      ...empty,
      memberships: [{ status: "active", ride: { status: "locked", departure_at: departure, payout_due_at: payoutDue } }],
      ownPayments: [{
        status: "paid", membership_status: "active", membership_role: "rider", ride_status: "locked",
        settlement_model: "receipt", settlement_refund_status: null,
      }],
      openSettlements: 1,
    };
    expect(deletionBlockers(input, now)).toEqual(["refund_pending", "settlement_pending"]);
  });

  it("blocks an own upcoming ride and an own ride waiting for its payout", () => {
    expect(deletionBlockers({ ...empty, initiatedRides: [{ status: "open", departure_at: future }] }, now))
      .toEqual(["upcoming_ride"]);
    expect(deletionBlockers({ ...empty, initiatedRides: [{ status: "locked", departure_at: past }] }, now))
      .toEqual(["unsettled_payout"]);
  });

  it("tells an initiator who cancelled that the ride waits for a takeover, not to cancel it", () => {
    expect(deletionBlockers({
      ...empty,
      initiatedRides: [{ status: "initiator_needed", departure_at: future }],
      // the riders' money waits for whoever takes over, not for this user
      payoutPayments: [{ status: "paid", ride_status: "initiator_needed" }],
    }, now)).toEqual(["takeover_pending"]);
    expect(DELETION_BLOCKER_MESSAGES.takeover_pending).not.toMatch(/Storniere/);
  });

  it.each(["paid", "retained", "transfer_failed"])("blocks held money (%s) that still waits for the payout", (status) => {
    expect(deletionBlockers({ ...empty, payoutPayments: [{ status, ride_status: "completed" }] }, now))
      .toEqual(["unsettled_payout"]);
  });

  it("blocks an open dispute", () => {
    expect(deletionBlockers({ ...empty, openDisputes: 1 }, now)).toEqual(["open_dispute"]);
  });

  it("looks for disputes only on rides where the user is still a party", () => {
    expect(disputeRideIds({
      initiatedRides: [
        { id: "own-open", status: "open" },
        { id: "own-done", status: "completed" },
        { id: "own-left", status: "initiator_needed" },
        { id: "own-cancelled", status: "cancelled" },
      ],
      memberships: [
        { ride_group_id: "seat-active", status: "active" },
        { ride_group_id: "seat-noshow", status: "no_show" },
        { ride_group_id: "seat-late-held", status: "cancelled_late" },
        { ride_group_id: "seat-late-refunded", status: "cancelled_late" },
        { ride_group_id: "seat-free", status: "cancelled_free" },
        { ride_group_id: "seat-expired", status: "expired" },
      ],
      ownPayments: [
        { ride_group_id: "seat-late-held", status: "retained" },
        { ride_group_id: "seat-late-refunded", status: "refunded" },
        { ride_group_id: "seat-free", status: "refunded" },
      ],
    })).toEqual(["own-done", "own-open", "seat-active", "seat-late-held", "seat-noshow"]);
  });

  it("lists every reason once, in a fixed order", () => {
    const blockers = deletionBlockers({
      memberships: [
        { status: "active", ride: { status: "open", departure_at: future } },
        { status: "active", ride: { status: "locked", departure_at: past } },
      ],
      initiatedRides: [
        { status: "open", departure_at: future },
        { status: "locked", departure_at: past },
        { status: "initiator_needed", departure_at: future },
      ],
      payoutPayments: [{ status: "paid", ride_status: "locked" }],
      ownPayments: [{ status: "paid", membership_status: "cancelled_free", membership_role: "rider", ride_status: "open" }],
      openDisputes: 2,
      openSettlements: 3,
      openObjections: 1,
    }, now);
    expect(blockers).toEqual([
      "upcoming_ride",
      "open_membership",
      "takeover_pending",
      "unsettled_payout",
      "refund_pending",
      "settlement_pending",
      "open_dispute",
    ]);
  });

  it("explains each reason in German, informal and without dashes", () => {
    const all = deletionRefusalMessage(Object.keys(DELETION_BLOCKER_MESSAGES) as Array<keyof typeof DELETION_BLOCKER_MESSAGES>);
    expect(all.startsWith("Dein Konto kann gerade noch nicht gelöscht werden.")).toBe(true);
    for (const text of Object.values(DELETION_BLOCKER_MESSAGES)) {
      expect(all).toContain(text);
      expect(text).not.toMatch(/[—–]/);
      expect(text).not.toMatch(/\b(Sie|Ihr|Ihre)\b/);
    }
    expect(deletionRefusalMessage([])).toBe("");
  });

  it("frees the address with a placeholder that never reaches anyone", () => {
    expect(deletedAccountEmail("6F1C2A9E-3B7D-4C11-9A0E-2D5F8B7C4E10"))
      .toBe("geloescht-6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10@taxi-teilen.de");
  });

  it("replaces the old address in the send log with that placeholder (anonymize_account)", () => {
    const fn = MIGRATION.slice(MIGRATION.indexOf("FUNCTION public.anonymize_account"));
    const body = fn.slice(0, fn.indexOf("$$;"));
    expect(body).toMatch(/UPDATE public\.email_send_log\s+SET recipient_email = 'geloescht-' \|\| lower\(p_user::text\) \|\| '@taxi-teilen\.de'/);
    // both the profile and the login address, read before they are removed
    expect(body.indexOf("lower(u.email)")).toBeGreaterThan(-1);
    expect(body.indexOf("lower(u.email)")).toBeLessThan(body.indexOf("UPDATE public.profiles"));
  });
});

describe("anonymize_account after the receipt settlement (20261215130000) and the top-ups (20261217100000)", () => {
  const migrations = readdirSync(join(ROOT, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort();
  const defining = migrations.filter((f) =>
    /CREATE OR REPLACE FUNCTION public\.anonymize_account\(/.test(readFileSync(join(ROOT, "supabase/migrations", f), "utf8")));
  const latest = readFileSync(join(ROOT, "supabase/migrations", defining[defining.length - 1]), "utf8");
  const fromFn = latest.slice(latest.indexOf("FUNCTION public.anonymize_account"));
  const body = fromFn.slice(0, fromFn.indexOf("$$;"));

  it("is the last definition and keeps everything the account migration did", () => {
    expect(defining[defining.length - 1]).toBe("20261217100000_democratic_settlement.sql");
    expect(defining).toContain("20261215130000_account_settlement.sql");
    const old = MIGRATION.slice(MIGRATION.indexOf("FUNCTION public.anonymize_account"));
    const oldBody = old.slice(0, old.indexOf("$$;"));
    for (const stmt of [
      "UPDATE public.profiles", "UPDATE public.memberships", "UPDATE public.chat_messages",
      "DELETE FROM public.email_change_requests", "UPDATE public.email_send_log",
    ]) {
      expect(oldBody).toContain(stmt);
      expect(body).toContain(stmt);
    }
    expect(body.indexOf("lower(u.email)")).toBeLessThan(body.indexOf("UPDATE public.profiles"));
    expect(body).toContain("'geloescht-' || lower(p_user::text) || '@taxi-teilen.de'");
    expect(latest).toMatch(/SECURITY DEFINER\s+SET search_path = ''/);
    expect(latest).toMatch(/REVOKE EXECUTE ON FUNCTION public\.anonymize_account\(uuid\) FROM PUBLIC, anon, authenticated;/);
  });

  it("scrubs the saved payment method of top-up mandates, keeps the top-ups (financial record)", () => {
    expect(body).toMatch(/UPDATE public\.payment_mandates\s+SET stripe_payment_method_id = NULL, card_last4 = NULL, card_brand = NULL/);
    expect(body).not.toMatch(/DELETE FROM public\.settlement_topups/);
  });

  it("clears the user's objection texts and their answers as initiator", () => {
    expect(body).toMatch(/UPDATE public\.receipt_objections\s+SET note = NULL\s+WHERE user_id = p_user/);
    expect(body).toMatch(/SET initiator_response = NULL[\s\S]*g\.initiator_id = p_user/);
  });

  it("masks mails still queued to the old address and scrubs dead letters", () => {
    expect(body).toContain("'transactional_emails', 'auth_emails'");
    expect(body).toMatch(/'log_recipient'/);
    expect(body).toMatch(/message - %L - %L/);
    // a missing queue or privilege must not fail the deletion
    expect(body).toMatch(/EXCEPTION WHEN insufficient_privilege OR undefined_table OR undefined_column THEN\s+RAISE WARNING/);
    // live apply strips whole-line comments: no "--" inside string literals
    for (const lit of latest.match(/'[^']*'/g) ?? []) expect(lit).not.toContain("--");
  });
});

describe("phone number outside the profile", () => {
  it("is not written to the auth user's metadata at signup", () => {
    const meta = signupUserMetadata({ fullName: "Anna Schmidt", termsAcceptedAt: "2026-12-12T10:00:00Z" });
    expect(meta).toEqual({ full_name: "Anna Schmidt", terms_accepted_at: "2026-12-12T10:00:00Z" });
    expect(Object.keys(meta)).not.toContain("phone");
    const signup = readFileSync(join(ROOT, "supabase/functions/auth-signup/index.ts"), "utf8");
    expect(signup).toMatch(/signupUserMetadata\(/);
    expect(signup).not.toMatch(/\bphone:\s*reg\.phone/);
  });

  it("is removed from existing auth metadata by the migration", () => {
    expect(MIGRATION).toMatch(/SET raw_user_meta_data = raw_user_meta_data - 'phone'/);
  });

  it("is cleared from the auth metadata on deletion, with the address copies", () => {
    for (const key of ["full_name", "name", "phone", "terms_accepted_at", "email", "email_verified"]) {
      expect(DELETED_USER_METADATA[key]).toBeNull();
    }
    expect(Object.keys(DELETED_USER_METADATA)).not.toContain("sub");
    expect(Object.isFrozen(DELETED_USER_METADATA)).toBe(true);
  });
});

describe("e-mail change code", () => {
  it("has 8 digits", () => {
    expect(EMAIL_CHANGE_CODE_LENGTH).toBe(8);
    for (let i = 0; i < 50; i++) expect(generateNumericCode()).toMatch(/^\d{8}$/);
  });

  it("skips bytes that would make low digits more likely", () => {
    // 250..255 are dropped; 0..249 map to byte % 10
    const fill = (bytes: Uint8Array) => {
      bytes.set([255, 250, 3, 251, 17, 249, 0, 9, 42, 100, 99, 7, 5, 1, 2, 4].slice(0, bytes.length));
      return bytes;
    };
    expect(generateNumericCode(8, fill)).toBe("37909209");
  });

  it("spreads digits evenly", () => {
    const counts = new Array(10).fill(0);
    for (let i = 0; i < 2000; i++) for (const d of generateNumericCode()) counts[Number(d)]++;
    for (const c of counts) expect(c).toBeGreaterThan(1300); // expected 1600 each
  });

  it.each([
    ["12345678", "12345678"],
    [" 1234 5678 ", "12345678"],
    ["1234-5678", "12345678"],
    ["１２３４５６７８", "12345678"],
    ["1234567", null],
    ["123456789", null],
    ["1234567a", null],
    [12345678, null],
  ])("reads %j as %j", (input, expected) => {
    expect(normalizeEmailChangeCode(input)).toBe(expected);
  });

  it("masks the new address in the notice to the old one", () => {
    expect(maskEmail("anna.schmidt@example.com")).toBe("an***@example.com");
    expect(maskEmail("ab@example.com")).toBe("a***@example.com");
    expect(maskEmail("a@example.com")).toBe("a***@example.com");
    expect(maskEmail("nonsense")).toBe("***");
  });

  it("signs the inbox with the code, so one mail's code never passes for the other", () => {
    const user = "6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10";
    expect(emailChangeCodeMessage(user, "new", "12345678")).not.toBe(emailChangeCodeMessage(user, "old", "12345678"));
    expect(emailChangeCodeMessage(user, "old", "12345678")).toContain(user);
  });

  it("is confirmed in the database only with both codes and the same login address", () => {
    const fn = MIGRATION.slice(MIGRATION.indexOf("FUNCTION public.consume_email_change_code("));
    const body = fn.slice(0, fn.indexOf("$$;"));
    expect(body).toMatch(/p_old_email text,\s*p_new_code_hash text,\s*p_old_code_hash text/);
    expect(body).toMatch(/FOR UPDATE/);
    expect(body).toMatch(/lower\(r\.old_email\) IS DISTINCT FROM lower\(p_old_email\)/);
    expect(body).toMatch(/new_ok := p_new_code_hash IS NOT NULL AND r\.new_code_hash = p_new_code_hash/);
    expect(body).toMatch(/old_ok := p_old_code_hash IS NOT NULL AND r\.old_code_hash = p_old_code_hash/);
    expect(body).toMatch(/IF new_ok AND old_ok THEN/);
    expect(MIGRATION).toMatch(/old_code_hash text NOT NULL/);
    expect(MIGRATION).toMatch(
      /REVOKE EXECUTE ON FUNCTION public\.consume_email_change_code\(uuid, text, text, text, integer\)\s+FROM PUBLIC, anon, authenticated/,
    );
  });

  it("drops an open address change when the password changes", () => {
    expect(MIGRATION).toMatch(/AFTER UPDATE OF encrypted_password ON auth\.users/);
    expect(MIGRATION).toMatch(/DELETE FROM public\.email_change_requests WHERE user_id = NEW\.id/);
    const password = readFileSync(join(ROOT, "supabase/functions/account-password/index.ts"), "utf8");
    expect(password).toMatch(/dropEmailChange\(/);
  });
});

describe("mail opt-out classification", () => {
  it("treats only reminders and hints as optional", () => {
    // witness_prompt: receipt rides (settlement merge), "Wenn du magst, mach ein Foto vom Taxameter"
    expect([...OPTIONAL_MAIL_LABELS].sort()).toEqual(["flight_cancelled", "flight_delayed", "reminder_48h", "unfilled_choice", "witness_prompt"]);
    for (const label of TRANSACTIONAL_MAIL_LABELS) expect(isOptionalMail(label)).toBe(false);
    expect(OPTIONAL_MAIL_LABELS.filter((l) => (TRANSACTIONAL_MAIL_LABELS as readonly string[]).includes(l))).toEqual([]);
  });

  it("always sends transactional mails, optional ones only with consent", () => {
    for (const setting of [true, false, null, undefined]) {
      expect(shouldSendMail("join_confirmed", setting)).toBe(true);
      expect(shouldSendMail("cancelled_late", setting)).toBe(true);
      expect(shouldSendMail("payout_sent", setting)).toBe(true);
      expect(shouldSendMail("some_new_label", setting)).toBe(true); // unknown = transactional
    }
    expect(shouldSendMail("reminder_48h", true)).toBe(true);
    expect(shouldSendMail("reminder_48h", false)).toBe(false);
    expect(shouldSendMail("reminder_48h", null)).toBe(false);
  });

  // Every enqueueEmail call in the edge functions names a classified label,
  // and every optional one passes the recipient's userId for the lookup.
  // Labels are resolved from the call's label argument, also when a helper
  // passes it through (cron-settlement sendOnce, stripe-settlement-notify) or
  // builds it at runtime (admin_settlement_${kind}); see mail-label-scan.ts
  // and mail-labels.test.ts.
  const calls = scanMailCalls(ROOT);
  const classified = new Set<string>([...OPTIONAL_MAIL_LABELS, ...TRANSACTIONAL_MAIL_LABELS]);

  it("finds the call sites", () => {
    expect(calls.length).toBeGreaterThanOrEqual(15);
  });

  it.each(calls.map((c) => [`${c.file}:${c.line}`, c] as const))("classifies the label in %s", (_where, call) => {
    expect(call.unresolved).toEqual([]);
    const labels = call.labels.map((l) => l.label);
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(mailLabelClass(label), label).not.toBeNull();
    if (labels.some(isOptionalMail)) expect(call.text).toMatch(/userId/);
  });

  it("uses every classified label somewhere", () => {
    const used = new Set(calls.flatMap((c) => c.labels.map((l) => l.label)));
    for (const label of classified) expect(used.has(label), label).toBe(true);
  });
});

describe("enqueueEmail respects reminder_emails", () => {
  type Emails = typeof import("../../supabase/functions/_shared/emails");
  let enqueueEmail: Emails["enqueueEmail"];
  let templates: Emails["templates"];
  const ctx = { routeName: "Kiel → Hamburg Airport", departureLabel: "Di., 14. Juli um 06:30 Uhr", rideUrl: "https://taxi-teilen.de/fahrt/x" };

  beforeAll(async () => {
    vi.stubGlobal("Deno", { env: { get: () => undefined } });
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    ({ enqueueEmail, templates } = await import("../../supabase/functions/_shared/emails"));
  });

  const setup = (reminder_emails: boolean | null) => {
    const db = new FakeDb();
    db.tables.profiles = [{ user_id: "u1", email: "anna@example.com", reminder_emails }];
    type Admin = Parameters<typeof enqueueEmail>[0];
    return { db, admin: db as unknown as Admin };
  };

  it("skips an optional mail when switched off", async () => {
    const { db, admin } = setup(false);
    expect(await enqueueEmail(admin, "anna@example.com", templates.reminder(ctx), "reminder_48h", { userId: "u1" })).toBe(false);
    expect(db.emails).toEqual([]);
  });

  it("sends an optional mail when switched on", async () => {
    const { db, admin } = setup(true);
    expect(await enqueueEmail(admin, "anna@example.com", templates.unfilled_choice(ctx), "unfilled_choice", { userId: "u1" })).toBe(true);
    expect(db.emails.map((m) => m.label)).toEqual(["unfilled_choice"]);
  });

  it("looks the setting up by address when no userId is given", async () => {
    const { db, admin } = setup(false);
    await enqueueEmail(admin, "anna@example.com", templates.reminder(ctx), "reminder_48h");
    expect(db.emails).toEqual([]);
  });

  it("skips an optional mail when the setting cannot be read", async () => {
    const { db, admin } = setup(true);
    db.failNext("profiles", "select");
    await enqueueEmail(admin, "anna@example.com", templates.reminder(ctx), "reminder_48h", { userId: "u1" });
    expect(db.emails).toEqual([]);
  });

  it("always sends transactional mails, without looking anything up", async () => {
    const { db, admin } = setup(false);
    db.failNext("profiles", "select"); // would make an optional mail fail closed
    expect(await enqueueEmail(admin, "anna@example.com", templates.cancelled_late(ctx, 2450), "cancelled_late", { userId: "u1" })).toBe(true);
    expect(await enqueueEmail(admin, "anna@example.com", templates.account_deleted(), "account_deleted")).toBe(true);
    expect(db.emails.map((m) => m.label)).toEqual(["cancelled_late", "account_deleted"]);
  });

  it("logs the deletion notice under the placeholder, not under the old address", async () => {
    const { db, admin } = setup(true);
    const placeholder = deletedAccountEmail("6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10");
    await enqueueEmail(admin, "anna@example.com", templates.account_deleted(), "account_deleted", { logAs: placeholder });
    const payload = db.rpcCalls.find((c) => c.fn === "enqueue_email")!.args.payload as Record<string, unknown>;
    expect(payload.to).toBe("anna@example.com");
    expect(payload.log_recipient).toBe(placeholder);
    // without logAs nothing changes
    await enqueueEmail(admin, "anna@example.com", templates.cancelled_late(ctx, 2450), "cancelled_late");
    const second = db.rpcCalls.filter((c) => c.fn === "enqueue_email")[1].args.payload as Record<string, unknown>;
    expect(second).not.toHaveProperty("log_recipient");
    // the queue worker writes that value into email_send_log
    const worker = readFileSync(join(ROOT, "supabase/functions/process-email-queue/index.ts"), "utf8");
    const logged = [...worker.matchAll(/recipient_email:\s*([^,\n]+)/g)].map((m) => m[1].trim());
    expect(logged.length).toBeGreaterThan(0);
    for (const value of logged) expect(value).toBe("payload.log_recipient || payload.to");
  });

  it("tells the deleted user what is gone at Stripe and what Stripe keeps", () => {
    const mail = templates.account_deleted();
    expect(mail.text).toMatch(/gespeicherten Karten entfernt/);
    expect(mail.text).toMatch(/Rechnungsadresse und USt-IdNr\./);
    expect(mail.text).toMatch(/bewahrt Stripe/);
    expect(mail.text.split("\n-- \n")[0]).not.toMatch(/[—–]/);
  });

  it("tells where to switch optional mails off, and only in those", () => {
    for (const mail of [
      templates.reminder(ctx),
      templates.unfilled_choice(ctx),
      templates.flight_cancelled(ctx, "Mara", "EW 9461"),
      templates.flight_delayed(ctx, "Mara", "EW 9461", 55, "22:10 Uhr"),
    ]) {
      expect(mail.text).toContain("unter Mein Konto abschalten");
      expect(mail.html).toContain('href="https://www.taxi-teilen.de/konto"');
    }
    expect(templates.join_confirmed(ctx, 2450).text).not.toContain("abschalten");
  });
});
