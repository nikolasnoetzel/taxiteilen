// Every e-mail template (supabase/functions/_shared/emails.ts + email-layout.ts):
// one layout, escaped user text, tidy plain text, small enough for Gmail.
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Rendered } from "../../supabase/functions/_shared/emails";

type Templates = typeof import("../../supabase/functions/_shared/emails").templates;
let templates: Templates;

beforeAll(async () => {
  // authLinkValidity() reads Deno.env; siteUrl() falls back to its default
  vi.stubGlobal("Deno", { env: { get: () => undefined } });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  ({ templates } = await import("../../supabase/functions/_shared/emails"));
});

const RIDE = "https://taxi-teilen.de/fahrt/6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10";
const ctx = { routeName: "Kiel → Hamburg Airport", departureLabel: "Di., 14. Juli um 06:30 Uhr", rideUrl: RIDE };
const LINK = "https://taxi-teilen.de/auth/confirm?token_hash=abc&type=recovery";

const all = (): [string, Rendered][] => [
  ["join_confirmed", templates.join_confirmed(ctx, 2450)],
  ["new_rider", templates.new_rider(ctx, "Anna", 1)],
  ["ride_locked_rider", templates.ride_locked_rider(ctx, "Kiel Hbf, Taxistand")],
  ["ride_locked_initiator", templates.ride_locked_initiator(ctx, 3, 7350)],
  ["reminder", templates.reminder(ctx)],
  ["cancelled_free", templates.cancelled_free(ctx, 2450)],
  ["cancelled_late", templates.cancelled_late(ctx, 2450)],
  ["seat_freed", templates.seat_freed(ctx, "Jonas")],
  ["ride_dissolved", templates.ride_dissolved(ctx, 3180)],
  ["takeover_offer", templates.takeover_offer(ctx, "Mo., 13. Juli um 04:30 Uhr")],
  ["payout_sent", templates.payout_sent(ctx, 7350)],
  ["no_show_marked", templates.no_show_marked(ctx, 2450)],
  ["unfilled_choice", templates.unfilled_choice(ctx)],
  ["payout_blocked", templates.payout_blocked(ctx, 7350)],
  ["dispute_opened", templates.dispute_opened(ctx)],
  ["dispute_resolved_reporter", templates.dispute_resolved_reporter(ctx, "resolved_refund", 2450)],
  ["dispute_resolved_initiator", templates.dispute_resolved_initiator(ctx, "resolved_dissolve", { withheldCents: 0, payout: "none", strike: true })],
  ["booking_cancelled_unpaid", templates.booking_cancelled_unpaid(ctx)],
  ["confirm_signup", templates.confirm_signup("Anna", LINK, "482913")],
  ["confirm_signup_set_password", templates.confirm_signup_set_password("Anna", LINK, "482913")],
  ["reset_password", templates.reset_password(LINK, false, "482913")],
  ["account_exists", templates.account_exists(LINK, "482913")],
  ["flight_cancelled", templates.flight_cancelled(ctx, "Mara", "EW 9461")],
  ["flight_delayed", templates.flight_delayed(ctx, "Mara", "EW 9461", 55, "22:10 Uhr")],
  ["email_change_code", templates.email_change_code("48291375")],
  ["email_change_code_old", templates.email_change_code_old("57203914", "anna.neu@example.com")],
  ["email_changed", templates.email_changed("anna.neu@example.com")],
  ["password_changed", templates.password_changed()],
  ["account_deleted", templates.account_deleted()],
];

describe("every template", () => {
  it("covers all 29 templates", () => {
    expect(all().map(([name]) => name).sort()).toEqual(Object.keys(templates).sort());
  });

  it.each([...Array(29).keys()])("renders mail #%i in the shared layout", (i) => {
    const [, mail] = all()[i];
    expect(mail.html.startsWith("<!doctype html>")).toBe(true);
    expect(mail.html).toContain('<meta name="color-scheme" content="light dark">');
    expect(mail.html).toMatch(/<h1[^>]*>[^<]+<\/h1>/);
    // Hidden preheader right after <body>
    expect(mail.html).toMatch(/<body[^>]*>\s*<div style="display:none;[^"]*">[^<&]{10,}/);
    // No images, scripts or remote resources; well under Gmail's 102 KB clipping
    expect(mail.html).not.toMatch(/<(img|script|link|iframe)\b/i);
    expect(new TextEncoder().encode(mail.html).length).toBeLessThan(40_000);
    // Footer: why the mail comes, and the site
    expect(mail.html).toContain("Du bekommst diese E-Mail, weil");
    expect(mail.html).toContain('href="https://www.taxi-teilen.de/impressum"');
  });

  it.each([...Array(29).keys()])("has a tidy plain-text version (mail #%i)", (i) => {
    const [, mail] = all()[i];
    expect(mail.text).not.toMatch(/&(#\d+|#x[0-9a-f]+|[a-z]+);/i);
    expect(mail.text).not.toMatch(/<\/?[a-z][^>]*>/i);
    expect(mail.text).not.toMatch(/\n{3,}/);
    expect(mail.text).toContain("Du bekommst diese E-Mail, weil");
    expect(mail.text.trimEnd().endsWith("https://www.taxi-teilen.de")).toBe(true);
  });
});

describe("ride facts", () => {
  it("shows route, date and time in the card and in plain text", () => {
    const mail = templates.join_confirmed(ctx, 2450);
    expect(mail.html).toContain(">Kiel</td>");
    expect(mail.html).toContain(">Hamburg Airport</td>");
    expect(mail.html).toContain(">Di., 14. Juli</p>");
    expect(mail.html).toContain(">06:30 Uhr</p>");
    expect(mail.text).toContain("Strecke: Kiel → Hamburg Airport");
    expect(mail.text).toContain("Abfahrt: Di., 14. Juli um 06:30 Uhr");
    expect(mail.text).toContain("Bezahlt: 24,50\u00A0€");
  });

  it("splits the older ICU date format too, and keeps unknown formats whole", () => {
    const older = templates.reminder({ ...ctx, departureLabel: "Mo., 14. Juli, 06:30 Uhr" });
    expect(older.html).toContain(">Mo., 14. Juli</p>");
    expect(older.html).toContain(">06:30 Uhr</p>");
    const odd = templates.reminder({ ...ctx, departureLabel: "morgen früh" });
    expect(odd.html).toContain(">morgen früh</p>");
  });

  it("keeps the rules and amounts", () => {
    const join = templates.join_confirmed(ctx, 2450);
    expect(join.text).toMatch(/bis 24\sStunden vor Abfahrt/);
    expect(join.text).toContain("Danach wird der Betrag einbehalten.");
    const late = templates.cancelled_late(ctx, 2450);
    expect(late.text).toMatch(/weniger als 24\sStunden vor Abfahrt/);
    expect(late.text).toContain("24,50\u00A0€");
    const noShow = templates.no_show_marked(ctx, 2450);
    expect(noShow.text).toMatch(/innerhalb von 48\sStunden nach Abfahrt/);
    const locked = templates.ride_locked_initiator(ctx, 1, 7350);
    expect(locked.text).toContain("1 Mitfahrer ist verbindlich dabei");
    expect(locked.text).toMatch(/Auszahlung ca\. 48\sStunden nach Abfahrt/);
    const strike = templates.dispute_resolved_initiator(ctx, "resolved_dissolve", { withheldCents: 0, payout: "none", strike: true });
    // § 12 Abs. 2: the warning itself (reason, consequences, objection) comes in its own mail
    expect(strike.text).toContain("Dafür erhältst du eine Verwarnung.");
    expect(strike.text).toContain("schicken wir dir in einer eigenen E-Mail");
    expect(strike.text).not.toMatch(/Strike/);
  });

  it("promises no free cancellation to a booking under 24 hours before departure", () => {
    const late = templates.join_confirmed(ctx, 2450, false);
    expect(late.text).not.toContain("Kostenlos stornieren");
    expect(late.text).toMatch(/Weniger als 24\sStunden bis zur Abfahrt\. Bei Stornierung wird der Betrag einbehalten\./);
    expect(late.html).toContain("Bei Stornierung wird der Betrag einbehalten.");
    expect(templates.join_confirmed(ctx, 2450, true).text).toMatch(/Kostenlos stornieren kannst du bis 24\sStunden vor Abfahrt/);
  });

  it("links the button to the ride", () => {
    expect(templates.reminder(ctx).html).toContain(`href="${RIDE}"`);
    expect(templates.reminder(ctx).text).toContain(`Zur Fahrt:\n${RIDE}`);
  });
});

describe("user-controlled text stays escaped", () => {
  const hostile = `<img src=x onerror=alert(1)>"Ann'a" & Co`;

  it.each([
    ["new_rider", () => templates.new_rider(ctx, hostile, 0)],
    ["seat_freed", () => templates.seat_freed(ctx, hostile)],
    ["ride_locked_rider", () => templates.ride_locked_rider(ctx, hostile)],
    ["flight_cancelled", () => templates.flight_cancelled(ctx, hostile, "<b>LH1</b>")],
    ["flight_delayed", () => templates.flight_delayed(ctx, hostile, "<b>LH1</b>", 30, "<i>x</i>")],
    ["confirm_signup", () => templates.confirm_signup(hostile, LINK, "482913")],
    ["takeover_offer", () => templates.takeover_offer(ctx, "<i>x</i>")],
  ])("%s", (_name, render) => {
    const mail = render();
    expect(mail.html).not.toMatch(/<(img|b|i)[ >]/);
    expect(mail.html).not.toContain("<img");
    expect(mail.html).toMatch(/&lt;(img|b|i)/);
    // Plain text carries the (control-character-free) text as typed
    expect(mail.text).toMatch(/<img src=x onerror=alert\(1\)>|<b>LH1<\/b>|<i>x<\/i>/);
  });

  it("strips line breaks and bidi overrides from names", () => {
    const mail = templates.new_rider(ctx, "An\u202Ena\nBcc: x", 2);
    expect(mail.subject).toBe("An na Bcc: x fährt mit (Kiel → Hamburg Airport)");
    expect(mail.html).not.toContain("\u202E");
  });
});
