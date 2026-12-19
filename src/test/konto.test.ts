// Pure helpers of "Mein Konto" (src/lib/konto.ts) and the copy rules of the
// new screens (informal "du", no em dash, no competitor names).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { RouteWithPlaces } from "@/hooks/use-routes";
import type { MembershipStatus, MyPaymentRow } from "@/integrations/supabase/types";
import { OPTIONAL_MAIL_LABELS } from "@/lib/account";
import {
  alwaysSentMailText,
  checkName,
  emailCodeDigits,
  exportFileName,
  formatPersonalPhone,
  INVALID_PHONE_TEXT,
  OPTIONAL_MAIL_DESCRIPTIONS,
  optionalMailList,
  passwordChangeProblem,
  paymentEntries,
  profileUpdateErrorText,
  publicName,
  receiptMailsApply,
  readPhoneInput,
  showPayoutSection,
} from "@/lib/konto";

describe("publicName (first name + initial of the last name)", () => {
  it.each([
    ["Anna Schmidt", "Anna S."],
    ["  Anna   Schmidt ", "Anna S."],
    ["Anna-Lena von Berg", "Anna-Lena B."],
    ["anna schmidt", "anna S."],
    ["Jürgen Özdemir", "Jürgen Ö."],
    ["Anna", "Anna"],
    ["Anna 2", "Anna"], // no letter to abbreviate
    ["Anna‮Schmidt", "Anna S."], // bidi override is not part of a name
  ])("%s → %s", (input, expected) => {
    expect(publicName(input)).toBe(expected);
  });

  it("is null without a name", () => {
    expect(publicName(null)).toBeNull();
    expect(publicName(undefined)).toBeNull();
    expect(publicName("   ")).toBeNull();
  });

  it("never shows the full last name", () => {
    expect(publicName("Maria Magdalena Mustermann")).not.toMatch(/Mustermann|Magdalena/);
  });
});

describe("checkName", () => {
  it("tidies spaces and accepts 2 to 80 characters", () => {
    expect(checkName("  Anna   Schmidt ")).toEqual({ name: "Anna Schmidt", error: null });
    expect(checkName("A").error).toMatch(/Vor- und Nachnamen/);
    expect(checkName("x".repeat(81)).error).toMatch(/höchstens 80/);
    expect(checkName("x".repeat(80)).error).toBeNull();
  });
});

describe("phone input and display", () => {
  it("reads what was typed: empty, valid (E.164) or invalid", () => {
    expect(readPhoneInput("  ")).toEqual({ kind: "empty" });
    expect(readPhoneInput("0171 1234567")).toEqual({ kind: "valid", e164: "+491711234567" });
    expect(readPhoneInput("+43 664 1234567")).toEqual({ kind: "valid", e164: "+436641234567" });
    expect(readPhoneInput("1234")).toEqual({ kind: "invalid" });
    expect(readPhoneInput("0171 ABC")).toEqual({ kind: "invalid" });
  });

  it("shows German mobile numbers with their network prefix, landlines at the area code", () => {
    expect(formatPersonalPhone("+491711234567")).toBe("0171 1234567");
    expect(formatPersonalPhone("+4915112345678")).toBe("0151 12345678");
    expect(formatPersonalPhone("+4940123456")).toBe("040 123456");
    expect(formatPersonalPhone("+436641234567")).toBe("+436641234567");
  });

  it("formats back into something readPhoneInput accepts again", () => {
    for (const e164 of ["+491711234567", "+4915112345678", "+4940123456", "+436641234567"]) {
      expect(readPhoneInput(formatPersonalPhone(e164))).toEqual({ kind: "valid", e164 });
    }
  });

  it("translates the database's invalid_phone", () => {
    expect(profileUpdateErrorText({ code: "22023", message: "invalid_phone" })).toBe(INVALID_PHONE_TEXT);
    expect(profileUpdateErrorText({ code: "P0001", message: "invalid_phone" })).toBe(INVALID_PHONE_TEXT);
    expect(profileUpdateErrorText({ code: "42501", message: "permission denied" })).toMatch(/nicht geklappt/);
    expect(profileUpdateErrorText(null)).toMatch(/nicht geklappt/);
  });
});

describe("sign-in helpers", () => {
  it("takes the 8 digits of the e-mail change code from what was typed or pasted", () => {
    expect(emailCodeDigits("1234 5678")).toBe("12345678");
    expect(emailCodeDigits("Dein Code: 1234-5678")).toBe("12345678");
    expect(emailCodeDigits("１２３４５６７８")).toBe("12345678");
    expect(emailCodeDigits("1234567890")).toBe("12345678");
    expect(emailCodeDigits("12ab")).toBe("12");
  });

  it("checks a password change before anything is sent", () => {
    expect(passwordChangeProblem("", "neues-passwort", "neues-passwort")).toMatch(/aktuelles Passwort/);
    expect(passwordChangeProblem("alt", "kurz", "kurz")).toMatch(/mindestens 8/);
    expect(passwordChangeProblem("alt", "ä".repeat(37), "ä".repeat(37))).toMatch(/zu lang/); // 74 bytes
    expect(passwordChangeProblem("alt", "neues-passwort", "neues-passwortX")).toMatch(/stimmen nicht/);
    expect(passwordChangeProblem("gleich-gleich", "gleich-gleich", "gleich-gleich")).toMatch(/unterscheiden/);
    expect(passwordChangeProblem("alt", "neues-passwort", "neues-passwort")).toBeNull();
  });
});

// ---------------------------------------------------------------------------

const ROUTE: RouteWithPlaces = {
  id: "route-1",
  hub_id: "hub-1",
  city_id: "city-1",
  fixed_price_cents: 9000,
  duration_min: 60,
  distance_km: 90,
  active: true,
  created_at: "2026-01-01T00:00:00Z",
  // Settlement columns (receipt rides); unused by the account helpers
  richtpreis_to_hub_cents: null,
  richtpreis_from_hub_cents: null,
  large_vehicle_surcharge_cents: 0,
  fare_low_to_hub_cents: null,
  fare_low_from_hub_cents: null,
  fare_high_to_hub_cents: null,
  fare_high_from_hub_cents: null,
  hub: { id: "hub-1", code: "HAM", name: "Hamburg Flughafen", city_name: "Hamburg", city_id: null, active: true, created_at: "" },
  city: { id: "city-1", slug: "kiel", name: "Kiel", active: true, created_at: "" },
};
const routes = new Map([[ROUTE.id, ROUTE]]);

function payment(
  id: string,
  membership: MembershipStatus | null,
  p: Partial<MyPaymentRow> = {},
  group: Partial<NonNullable<MyPaymentRow["ride_groups"]>> | null = {},
): MyPaymentRow {
  return {
    id: `p-${id}`,
    amount_cents: 2550,
    status: "paid",
    paid_at: null,
    refunded_at: null,
    created_at: "2026-12-01T10:00:00Z",
    ...p,
    memberships: membership ? { status: membership } : null,
    ride_groups:
      group === null
        ? null
        : { id: `g-${id}`, route_id: ROUTE.id, direction: "from_hub", departure_at: "2026-12-20T10:00:00Z", ...group },
  };
}

describe("paymentEntries", () => {
  it("lists charged payments in the order the query returns them, with ride, date, amount, status and refund", () => {
    const list = paymentEntries(
      [
        payment("b", "cancelled_free", { status: "refunded", paid_at: "2026-12-05T09:00:00Z", refunded_at: "2026-12-06T09:00:00Z" }, { direction: "to_hub" }),
        payment("c", "cancelled_late", { status: "retained", paid_at: "2026-12-03T09:00:00Z" }),
        payment("a", "active", { status: "paid", paid_at: "2026-12-02T09:00:00Z" }),
      ],
      routes,
    );
    expect(list.map((p) => [p.paymentId, p.outcome])).toEqual([
      ["p-b", "refunded"],
      ["p-c", "kept"],
      ["p-a", "paid"],
    ]);
    expect(list[0]).toMatchObject({ from: "Kiel", to: "Hamburg Flughafen", refundedAt: "2026-12-06T09:00:00Z", amountCents: 2550 });
    expect(list[2]).toMatchObject({ from: "Hamburg Flughafen", to: "Kiel", refundedAt: null, rideId: "g-a" });
  });

  it("leaves out payments where nothing was charged or the ride is not readable", () => {
    const list = paymentEntries(
      [
        payment("a", "pending_payment", { status: "requires_payment" }),
        payment("b", "expired", { status: "failed" }),
        payment("c", "active", {}, null),
        payment("d", null),
      ],
      routes,
    );
    expect(list).toEqual([]);
  });

  it("uses the same money rule as the Dashboard (paid out after the seat ended = kept)", () => {
    const [entry] = paymentEntries([payment("a", "no_show", { status: "transferred", paid_at: "2026-12-02T09:00:00Z" })], routes);
    expect(entry.outcome).toBe("kept");
    const [live] = paymentEntries([payment("b", "active", { status: "transferred", paid_at: "2026-12-02T09:00:00Z" })], routes);
    expect(live.outcome).toBe("paid");
  });

  it("falls back to the start of the payment and to an unknown route", () => {
    const [entry] = paymentEntries([payment("a", "active", { status: "paid" }, { route_id: "gone" })], routes);
    expect(entry).toMatchObject({ paidAt: "2026-12-01T10:00:00Z", from: null, to: null });
  });

  it("reads all own payments page by page instead of a capped list of bookings", () => {
    const hook = readFileSync(join(__dirname, "../hooks/use-account.ts"), "utf8");
    const fn = hook.slice(hook.indexOf("export function usePaymentHistory"));
    expect(fn).toMatch(/useInfiniteQuery/);
    expect(fn).toMatch(/\.from\("payments"\)/);
    expect(fn).toMatch(/\.range\(/);
    expect(fn).not.toMatch(/\.limit\(/);
  });
});

describe("sections", () => {
  it("shows Auszahlungen only with a Connect account or an offered ride", () => {
    expect(showPayoutSection(null)).toBe(false);
    expect(showPayoutSection({ has_connect_account: false, initiated_rides: 0 })).toBe(false);
    expect(showPayoutSection({ has_connect_account: true, initiated_rides: 0 })).toBe(true);
    expect(showPayoutSection({ has_connect_account: false, initiated_rides: 2 })).toBe(true);
  });

  it("names the export file after the German date", () => {
    expect(exportFileName(new Date("2026-12-12T22:30:00Z"))).toBe("taxiteilen-daten-2026-12-12.json");
    expect(exportFileName(new Date("2026-12-12T23:30:00Z"))).toBe("taxiteilen-daten-2026-12-13.json");
  });

  it("describes every mail that can be switched off, without promising flight alerts", () => {
    expect(Object.keys(OPTIONAL_MAIL_DESCRIPTIONS).sort()).toEqual([...OPTIONAL_MAIL_LABELS].sort());
    const list = optionalMailList();
    expect(list).toHaveLength(3); // the two flight mails read the same
    for (const text of list) {
      expect(text).not.toMatch(/benachrichtigen wir dich|automatisch|immer|garantiert/i);
    }
    expect(list.find((t) => /Flug/.test(t))).toMatch(/falls uns dazu Flugdaten vorliegen/);
    // Receipt rides (settlement merge): the taximeter photo hint joins the list
    // only while the receipt model is on
    const withReceipt = optionalMailList({ receiptRides: true });
    expect(withReceipt).toHaveLength(4);
    expect(withReceipt.find((t) => /Taxameter/.test(t))).toMatch(/Abrechnung nach Beleg/);
    expect(list.find((t) => /Taxameter/.test(t))).toBeUndefined();
  });

  it("names the receipt mails as always sent, including the initiator's reminder before the ride", () => {
    const base = alwaysSentMailText();
    // today's sentence, unchanged while there are no receipt rides
    expect(base).toBe(
      "E-Mails zu Zahlung, Stornierung, Erstattung, Auszahlung und Änderungen an deiner Fahrt bekommst du immer, " +
      "weil du sie für deine Buchung brauchst.");
    const receipt = alwaysSentMailText({ receiptRides: true });
    expect(receipt.startsWith(base)).toBe(true);
    expect(receipt).toMatch(/Taxibeleg/);
    expect(receipt).toMatch(/Erinnerung zwei Tage vor der Abfahrt/);
    for (const t of [base, receipt]) {
      expect(t).not.toMatch(/[—–]/);
      expect(t).not.toMatch(/\b(Sie|Ihr|Ihre)\b/);
    }
  });

  it("shows the receipt mails while the model is on or a receipt ride of the user still runs", () => {
    const ride = (settlement_model: string | null, status: string) => ({ group: { settlement_model, status } });
    expect(receiptMailsApply(true)).toBe(true);
    expect(receiptMailsApply(false)).toBe(false);
    expect(receiptMailsApply(false, [ride("fixed", "locked")])).toBe(false);
    expect(receiptMailsApply(false, [ride("receipt", "locked")])).toBe(true);
    expect(receiptMailsApply(false, [ride("receipt", "open")])).toBe(true);
    expect(receiptMailsApply(false, [ride("receipt", "completed"), ride("receipt", "cancelled")])).toBe(false);
    expect(receiptMailsApply(false, [{ group: null }])).toBe(false);
  });
});

// ---------------------------------------------------------------------------

const ROOT = join(__dirname, "../..");
const COPY_FILES = [
  "src/pages/Konto.tsx",
  "src/pages/Datenschutz.tsx",
  "src/components/ConnectStatus.tsx",
  "src/lib/konto.ts",
  ...readdirSync(join(ROOT, "src/components/konto")).map((f) => `src/components/konto/${f}`),
];

/** Source without comments: what can end up on screen. */
const withoutComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("copy rules of the new screens", () => {
  it.each(COPY_FILES)("%s: no em dash, no formal address, no competitor brand", (file) => {
    const text = withoutComments(readFileSync(join(ROOT, file), "utf8"));
    expect(text).not.toMatch(/—/);
    expect(text).not.toMatch(/\b(Sie haben|Ihre?n?|Ihnen)\b/);
    expect(text).not.toMatch(/\b(Uber|Bolt|FreeNow|Free Now|Lyft|BlaBlaCar)\b/);
  });

  it("names the operator in the privacy policy, without placeholders", () => {
    const text = readFileSync(join(ROOT, "src/pages/Datenschutz.tsx"), "utf8");
    for (const p of ["NMLN Verwaltung GmbH", "Leopoldstraße 20, 80802 München", "support@taxi-teilen.de"]) expect(text).toContain(p);
    for (const p of ["[BETREIBER]", "[STRASSE]", "[PLZ]", "[STADT]", "[EMAIL]"]) expect(text).not.toContain(p);
  });
});
