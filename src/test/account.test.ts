// "Mein Konto" rules (supabase/functions/_shared/account.ts) and the places
// that must stay in sync with them: the migration (phone window, column
// grants), the e-mail opt-out in enqueueEmail and the labels at every call site.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  deletedAccountEmail,
  DELETION_BLOCKER_MESSAGES,
  deletionBlockers,
  type DeletionInput,
  deletionRefusalMessage,
  EMAIL_CHANGE_CODE_LENGTH,
  generateNumericCode,
  isOptionalMail,
  maskEmail,
  normalizeEmailChangeCode,
  normalizePhone,
  OPTIONAL_MAIL_LABELS,
  PHONE_VISIBLE_HOURS_AFTER,
  PHONE_VISIBLE_HOURS_BEFORE,
  phoneVisibility,
  phoneWindow,
  shouldSendMail,
  TRANSACTIONAL_MAIL_LABELS,
} from "../../supabase/functions/_shared/account";
import { PROFILE_CLIENT_COLUMNS } from "@/integrations/supabase/types";
import { FakeDb } from "./fakes";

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
  const past = "2026-07-19T08:00:00Z";
  const empty: DeletionInput = { memberships: [], initiatedRides: [], payoutPayments: [], openDisputes: 0 };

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
      openDisputes: 0,
    }, now)).toEqual([]);
  });

  it("blocks an upcoming seat, also an unpaid one", () => {
    for (const status of ["active", "pending_payment"]) {
      expect(deletionBlockers({ ...empty, memberships: [{ status, ride: { status: "open", departure_at: future } }] }, now))
        .toEqual(["upcoming_ride"]);
    }
  });

  it("blocks a seat in a departed ride that is not settled yet", () => {
    expect(deletionBlockers({ ...empty, memberships: [{ status: "active", ride: { status: "locked", departure_at: past } }] }, now))
      .toEqual(["open_membership"]);
  });

  it("blocks an own upcoming ride and an own ride waiting for its payout", () => {
    expect(deletionBlockers({ ...empty, initiatedRides: [{ status: "initiator_needed", departure_at: future }] }, now))
      .toEqual(["upcoming_ride"]);
    expect(deletionBlockers({ ...empty, initiatedRides: [{ status: "locked", departure_at: past }] }, now))
      .toEqual(["unsettled_payout"]);
  });

  it.each(["paid", "retained", "transfer_failed"])("blocks held money (%s) that still waits for the payout", (status) => {
    expect(deletionBlockers({ ...empty, payoutPayments: [{ status, ride_status: "completed" }] }, now))
      .toEqual(["unsettled_payout"]);
  });

  it("blocks an open dispute", () => {
    expect(deletionBlockers({ ...empty, openDisputes: 1 }, now)).toEqual(["open_dispute"]);
  });

  it("lists every reason once, in a fixed order", () => {
    const blockers = deletionBlockers({
      memberships: [
        { status: "active", ride: { status: "open", departure_at: future } },
        { status: "active", ride: { status: "locked", departure_at: past } },
      ],
      initiatedRides: [{ status: "open", departure_at: future }, { status: "locked", departure_at: past }],
      payoutPayments: [{ status: "paid", ride_status: "locked" }],
      openDisputes: 2,
    }, now);
    expect(blockers).toEqual(["upcoming_ride", "open_membership", "unsettled_payout", "open_dispute"]);
  });

  it("explains each reason in German, informal and without dashes", () => {
    const all = deletionRefusalMessage(["upcoming_ride", "open_membership", "unsettled_payout", "open_dispute"]);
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
});

describe("mail opt-out classification", () => {
  it("treats only reminders and hints as optional", () => {
    expect([...OPTIONAL_MAIL_LABELS].sort()).toEqual(["flight_cancelled", "flight_delayed", "reminder_48h", "unfilled_choice"]);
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
  const calls: { file: string; text: string }[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".ts")) {
        const src = readFileSync(path, "utf8");
        let at = src.indexOf("enqueueEmail(");
        while (at >= 0) {
          if (!/function\s+$/.test(src.slice(Math.max(0, at - 20), at))) {
            let depth = 0;
            let end = at + "enqueueEmail".length;
            for (; end < src.length; end++) {
              if (src[end] === "(") depth++;
              else if (src[end] === ")" && --depth === 0) break;
            }
            calls.push({ file: path.slice(ROOT.length + 1), text: src.slice(at, end + 1) });
          }
          at = src.indexOf("enqueueEmail(", at + 1);
        }
      }
    }
  };
  walk(join(ROOT, "supabase/functions"));
  const classified = new Set<string>([...OPTIONAL_MAIL_LABELS, ...TRANSACTIONAL_MAIL_LABELS]);

  it("finds the call sites", () => {
    expect(calls.length).toBeGreaterThanOrEqual(15);
  });

  it.each(calls.map((c) => [c.file, c.text] as const))("classifies the label in %s", (_file, text) => {
    const labels = [...text.matchAll(/"([a-z][a-z0-9_]*)"/g)].map((m) => m[1]).filter((l) => classified.has(l));
    expect(labels.length).toBeGreaterThan(0);
    if (labels.some(isOptionalMail)) expect(text).toMatch(/userId/);
  });

  it("uses every classified label somewhere", () => {
    const used = new Set(calls.flatMap((c) => [...c.text.matchAll(/"([a-z][a-z0-9_]*)"/g)].map((m) => m[1])));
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

  it("tells where to switch optional mails off, and only in those", () => {
    for (const mail of [
      templates.reminder(ctx),
      templates.unfilled_choice(ctx),
      templates.flight_cancelled(ctx, "Mara", "EW 9461"),
      templates.flight_delayed(ctx, "Mara", "EW 9461", 55, "22:10 Uhr"),
    ]) {
      expect(mail.text).toContain("unter Mein Konto abschalten");
      expect(mail.html).toContain('href="https://taxi-teilen.de/konto"');
    }
    expect(templates.join_confirmed(ctx, 2450).text).not.toContain("abschalten");
  });
});
