// Package B1 (AGB § 6 Abs. 7, § 11, § 12): the pieces without a full
// simulation. P13 (a lost chargeback of a top-up only alerts, no warning),
// the sanction mails (no dashes, du-form, objection path), the chat limits of
// the frontend and the registration of the new functions.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { CHAT_MAX_LENGTH, chatCharsLeft, chatMessageError, chatReportReady, CHAT_REPORT_REASONS } from "@/lib/chat";
import { moderationReasonOk, warningState } from "@/lib/moderation";

vi.stubGlobal("Deno", { env: { get: () => undefined } });
const emails = await import("../../supabase/functions/_shared/emails");
const { sanctionTemplates: s, warningReasonLabel } = emails;
const { handleTopupDisputeClosed } = await import("../../supabase/functions/_shared/stripe-topup-webhook");
const { warningExpiresAt, warningWindowStart } = await import("../../supabase/functions/_shared/sanctions");

const plain = (x: string) => x.replace(/\u00a0/g, " ").replace(/\s+/g, " ");
const src = (path: string) => readFileSync(`supabase/functions/${path}`, "utf8");

const ctx = {
  routeName: "Kiel → Hamburg Airport",
  departureLabel: "Mo., 21. Dezember um 06:00 Uhr",
  rideUrl: "https://www.taxi-teilen.de/fahrt/r1",
  meetingPoint: null,
} as unknown as Parameters<typeof s.chat_report_received>[0];

describe("P13 lost chargeback of a top-up: admin alert only, no warning", () => {
  it("handleTopupDisputeClosed writes no strike and says so in the alert", async () => {
    const inserts: Array<{ table: string; row: unknown }> = [];
    const topup = { id: "t1", status: "succeeded", ride_group_id: "ride-1", payment_id: "pay-1", user_id: "user-1" };
    const chain = (table: string) => {
      const q: Record<string, unknown> = {};
      const self = () => q;
      Object.assign(q, {
        select: self, eq: self, in: self, is: self, delete: self,
        maybeSingle: async () => ({ data: table === "settlement_topups" ? topup : null, error: null }),
        insert: (row: unknown) => {
          inserts.push({ table, row });
          return { then: (ok: (v: unknown) => void) => ok({ data: null, error: null }) };
        },
        then: (ok: (v: unknown) => void) => ok({ data: [], error: null }),
      });
      return q;
    };
    const admin = { from: chain, rpc: async () => ({ data: { applied: true }, error: null }) };
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await handleTopupDisputeClosed(admin as never, { id: "dp_1", charge: "ch_1", status: "lost" } as never);
    expect(out).toBe("applied");
    expect(inserts.filter((i) => i.table === "strikes")).toEqual([]);
    const alert = errors.mock.calls.find((c) => c[0] === "settlement alert topup_disputed");
    expect(JSON.stringify(alert?.[1])).toContain("Keine automatische Verwarnung");
    errors.mockRestore();
  });

  it("the webhook source no longer inserts into strikes", () => {
    expect(src("_shared/stripe-topup-webhook.ts")).not.toMatch(/from\("strikes"\)/);
  });
});

describe("P15 no automatic objection lock", () => {
  it("review-receipt never writes objections_suspended_until; only admin-moderation does, after the warning mail", () => {
    expect(src("review-receipt/index.ts")).not.toMatch(/objections_suspended_until/);
    const mod = src("admin-moderation/index.ts");
    expect(mod).toMatch(/objection_warning_required/);
    expect(mod.indexOf("objection_warning_sent_at")).toBeLessThan(mod.indexOf("objections_suspended_until: until"));
  });

  it("the refusal names the e-mail path (server and app text)", () => {
    expect(src("object-receipt/index.ts")).toMatch(/per E-Mail an \$\{supportEmail\(\)\} Einspruch erheben/);
    const api = readFileSync("src/lib/api.ts", "utf8");
    expect(api).toMatch(/objections_suspended: `[^`]*per E-Mail an \$\{SUPPORT_EMAIL\} Einspruch erheben/);
  });
});

describe("P4 warning window", () => {
  it("a warning expires 12 months after it was given", () => {
    expect(warningExpiresAt(new Date("2026-12-19T10:00:00Z")).toISOString()).toBe("2027-12-19T10:00:00.000Z");
    expect(warningWindowStart(new Date("2026-12-19T10:00:00Z")).toISOString()).toBe("2025-12-19T10:00:00.000Z");
  });

  it("every warning path goes through recordWarning (mail per warning)", () => {
    for (const f of ["cancel-ride/index.ts", "resolve-dispute/index.ts", "review-receipt/index.ts", "_shared/settlement-topup-cron.ts"]) {
      expect(src(f), f).toMatch(/recordWarning\(/);
      expect(src(f), f).not.toMatch(/from\("strikes"\)\s*\.insert/);
    }
  });
});

describe("sanction mails (§ 11 Abs. 7, § 12 Abs. 2)", () => {
  const all = [
    s.warning_issued({ reason: "late_cancel_initiator", ride: ctx, automated: true, activeCount: 1, bannedNow: false, blocked: false, expiresLabel: "19.12.2027" }),
    s.warning_issued({ reason: "no_show_initiator", ride: ctx, automated: false, activeCount: 3, bannedNow: true, blocked: true, expiresLabel: "19.12.2027" }),
    s.warning_issued({ reason: "receipt_fraud", ride: null, automated: false, activeCount: 1, bannedNow: true, blocked: true, expiresLabel: "19.12.2027" }),
    s.warning_issued({ reason: "topup_unpaid", ride: ctx, automated: true, activeCount: 2, bannedNow: false, blocked: true, expiresLabel: "19.12.2027" }),
    s.warning_revoked({ reason: "late_cancel_initiator", ride: ctx, note: "Krankheit belegt.", activeCount: 2, banLifted: true, stillBlocked: false }),
    s.ban_lifted("Stellungnahme überzeugt."),
    s.objection_warning(180),
    s.objection_lock_set("18.01.2027", 30, "Wiederholt unbegründet."),
    s.objection_lock_lifted("Vorzeitig beendet."),
    s.chat_report_received(ctx),
    s.chat_report_decided(ctx, true, "Beleidigung."),
    s.chat_report_decided(ctx, false, "Kein Verstoß."),
    s.chat_message_removed(ctx, "Mo., 21. Dezember um 05:30 Uhr", "Beleidigung."),
  ];

  it("no en or em dash, brand spelled TaxiTeilen, du-form", () => {
    for (const m of all) {
      for (const part of [m.subject, m.text, m.html]) {
        expect(part).not.toMatch(/[\u2013\u2014]/);
        expect(part).not.toMatch(/Taxi Teilen|Taxiteilen\b/);
        // formal address ("Sie können", "Ihr Konto"); "Sie verstößt" about a message is fine
        expect(part).not.toMatch(/\bIhnen\b|\bIhr(e|en|em|er)? [A-ZÄÖÜ]|\bSie (können|haben|erhalten|sind|werden)\b/);
      }
    }
  });

  it("each decision mail names the objection path by e-mail (§ 11 Abs. 8)", () => {
    const decisions = [all[0], all[1], all[2], all[3], all[7], all[10], all[11], all[12]];
    for (const m of decisions) expect(plain(m.text)).toContain("support@taxi-teilen.de");
    for (const m of [all[0], all[1], all[2], all[3]]) expect(plain(m.text)).toContain("§ 11 Abs. 8");
  });

  it("the warning mail says what further warnings mean; the ban mail what the ban means", () => {
    expect(plain(all[0].text)).toContain("Mit der dritten nicht verfallenen Verwarnung sperren wir dein Konto");
    expect(plain(all[0].text)).toContain("Du kannst verlangen, dass ein Mitarbeiter sie überprüft.");
    expect(plain(all[1].text)).toContain("keine Fahrten anlegen, buchen oder übernehmen");
    expect(all[1].subject).toBe("Dein TaxiTeilen-Konto ist gesperrt");
    expect(plain(all[2].text)).not.toContain("nicht zu vertreten");
  });

  it("a staff-decided third warning: the mail says the ban itself is automatic and can be reviewed (§ 11 Abs. 5, 7)", () => {
    const banned = plain(all[1].text);
    expect(banned).toContain("Diese Entscheidung hat ein Mitarbeiter von TaxiTeilen getroffen.");
    expect(banned).toContain("Die Sperre selbst folgt automatisch aus der festen Regel des § 12 Abs. 4 der AGB");
    expect(banned).toContain("Du kannst verlangen, dass ein Mitarbeiter sie überprüft.");
    // automated warning: one sentence covers warning and ban; fraud ban: a staff decision, no automation sentence
    const automated = plain(s.warning_issued({ reason: "late_cancel_initiator", ride: ctx, automated: true, activeCount: 3, bannedNow: true, blocked: true, expiresLabel: "19.12.2027" }).text);
    expect(automated).not.toContain("Die Sperre selbst folgt automatisch");
    expect(automated).toContain("ohne vorherige Prüfung durch einen Mitarbeiter");
    expect(plain(all[2].text)).not.toContain("Die Sperre selbst folgt automatisch");
  });

  it("reason labels for the admin area", () => {
    expect(warningReasonLabel("topup_unpaid")).toBe("Nachzahlung nicht fristgerecht bezahlt");
    expect(warningReasonLabel("unknown")).toBe("Verwarnung");
  });
});

describe("group chat limits (Q2)", () => {
  it("1000 characters, counted as characters, blank refused", () => {
    expect(CHAT_MAX_LENGTH).toBe(1000);
    expect(chatMessageError("x".repeat(1000))).toBeNull();
    expect(chatMessageError("x".repeat(1001))).toMatch(/höchstens 1000 Zeichen/);
    expect(chatMessageError("   ")).toMatch(/Nachricht/);
    expect(chatMessageError("😀".repeat(1000))).toBeNull();
    expect(chatCharsLeft("x".repeat(990))).toBe(10);
    expect(chatCharsLeft("x".repeat(1200))).toBe(0);
  });

  it("the same limit as the database constraint", () => {
    const sql = readFileSync("supabase/migrations/20261220100000_sanctions_moderation.sql", "utf8");
    expect(sql).toContain(`char_length(message) <= ${CHAT_MAX_LENGTH}`);
    for (const r of CHAT_REPORT_REASONS) expect(sql).toContain(`'${r.value}'`);
  });

  it("'Sonstiges' needs a short description", () => {
    expect(chatReportReady("insult", "")).toBe(true);
    expect(chatReportReady("other", "  ")).toBe(false);
    expect(chatReportReady("other", "Spam-Link")).toBe(true);
  });
});

describe("admin moderation helpers", () => {
  it("reasons need 5 characters; a warning counts until it expires or is revoked", () => {
    expect(moderationReasonOk(" ok  ")).toBe(false);
    expect(moderationReasonOk("Krank")).toBe(true);
    const now = Date.parse("2026-12-19T00:00:00Z");
    expect(warningState({ revoked_at: null, expires_at: "2027-01-01T00:00:00Z" }, now)).toBe("active");
    expect(warningState({ revoked_at: null, expires_at: "2026-12-01T00:00:00Z" }, now)).toBe("expired");
    expect(warningState({ revoked_at: "2026-12-10T00:00:00Z", expires_at: "2027-01-01T00:00:00Z" }, now)).toBe("revoked");
  });
});

describe("new edge functions are registered with verify_jwt", () => {
  it("config.toml", () => {
    const toml = readFileSync("supabase/config.toml", "utf8");
    for (const fn of ["admin-moderation", "report-chat-message"]) {
      expect(toml).toMatch(new RegExp(`\\[functions\\.${fn}\\]\\s*\\nverify_jwt = true`));
    }
  });

  it("admin-moderation checks the admin role through the shared helpers", () => {
    const mod = src("admin-moderation/index.ts");
    expect(mod).toMatch(/await requireUser\(req\)/);
    expect(mod).toMatch(/await requireAdmin\(admin, user\.id\)/);
  });
});
