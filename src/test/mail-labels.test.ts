// Every mail label used anywhere in supabase/functions is classified as
// transactional (always sent) or optional (switchable in Mein Konto), also the
// labels that are built at runtime or passed through helpers (cron-settlement
// sendOnce, stripe-settlement-notify, admin_settlement_${kind}). The opt-out
// must never suppress a mail about money, a decision, a required action or a
// deadline; admin mails are always transactional.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  isOptionalMail,
  mailLabelClass,
  OPTIONAL_MAIL_LABELS,
  shouldSendMail,
  TRANSACTIONAL_MAIL_LABEL_PATTERNS,
  TRANSACTIONAL_MAIL_LABELS,
} from "../../supabase/functions/_shared/account";
import { scanMailCalls } from "./mail-label-scan";

const ROOT = join(__dirname, "../..");
const calls = scanMailCalls(ROOT);
const used = calls.flatMap((c) => c.labels.map((l) => ({ ...l, call: `${c.file}:${c.line}`, text: c.text })));

describe("mail labels", () => {
  it("finds the call sites, including the settlement ones", () => {
    expect(calls.length).toBeGreaterThanOrEqual(40);
    const files = new Set(calls.map((c) => c.file));
    for (const f of [
      "supabase/functions/cron-settlement/index.ts",
      "supabase/functions/_shared/stripe-settlement-notify.ts",
      "supabase/functions/_shared/settlement-io.ts",
      "supabase/functions/cron-reminders/index.ts",
      "supabase/functions/account-delete/index.ts",
    ]) {
      expect(files).toContain(f);
    }
  });

  it("resolves every label, also the ones passed through helpers", () => {
    expect(calls.flatMap((c) => c.unresolved)).toEqual([]);
    for (const c of calls) expect(c.labels.length, `${c.file}:${c.line}`).toBeGreaterThan(0);
    const labels = new Set(used.map((u) => u.label));
    // cron-settlement sendOnce(..., label) and stripe-settlement-notify (key)
    for (const l of ["receipt_nudge", "witness_prompt", "receipt_reminder_1", "settlement_result_rider", "payout_sent_receipt", "payout_blocked"]) {
      expect(labels, l).toContain(l);
    }
    // admin_settlement_${kind} (settlement-io, stripe-settlement-notify)
    expect(used.filter((u) => u.pattern && u.label.startsWith("admin_settlement_")).length).toBeGreaterThanOrEqual(2);
  });

  it("classifies every label used anywhere in supabase/functions", () => {
    const unclassified = used.filter((u) => mailLabelClass(u.label) === null).map((u) => `${u.label} (${u.origin})`);
    expect(unclassified).toEqual([]);
  });

  it("never lets the opt-out touch a label built at runtime", () => {
    for (const u of used.filter((x) => x.pattern)) {
      expect(mailLabelClass(u.label), `${u.label} (${u.origin})`).toBe("transactional");
      expect(shouldSendMail(u.label, false)).toBe(true);
    }
  });

  it("passes the recipient's userId wherever an optional label can be sent", () => {
    for (const u of used.filter((x) => isOptionalMail(x.label))) {
      expect(u.text, `${u.label} at ${u.call}`).toMatch(/userId/);
    }
  });

  it("keeps the two lists and the patterns apart", () => {
    const optional = OPTIONAL_MAIL_LABELS as readonly string[];
    const transactional = TRANSACTIONAL_MAIL_LABELS as readonly string[];
    expect(optional.filter((l) => transactional.includes(l))).toEqual([]);
    for (const l of optional) {
      expect(TRANSACTIONAL_MAIL_LABEL_PATTERNS.some((p) => p.test(l)), l).toBe(false);
      expect(mailLabelClass(l)).toBe("optional");
    }
    for (const l of transactional) expect(mailLabelClass(l)).toBe("transactional");
    expect(new Set(transactional).size).toBe(transactional.length);
    expect(new Set(optional).size).toBe(optional.length);
  });

  it("sends every settlement mail about money, a decision or a deadline regardless of the setting", () => {
    for (const label of [
      // the receipt duty: missing it costs money
      "reminder_initiator_receipt",
      "receipt_nudge",
      "receipt_reminder_1",
      "receipt_reminder_2",
      "receipt_resubmit",
      "receipt_hold_initiator",
      // decisions and money
      "receipt_submitted_initiator",
      "receipt_in_check_initiator",
      "receipt_submitted_rider",
      "receipt_present_rider",
      "objection_received",
      "objection_initiator",
      "settlement_capped_initiator",
      "settlement_delayed_rider",
      "settlement_result_rider",
      "settlement_correction_rider",
      "payout_sent_receipt",
      // admins
      "admin_settlement_digest",
      "admin_settlement_balance_low",
      "admin_settlement_hold_started",
      "admin_settlement_other",
    ]) {
      for (const setting of [true, false, null, undefined]) expect(shouldSendMail(label, setting), label).toBe(true);
      expect(isOptionalMail(label), label).toBe(false);
    }
    expect(shouldSendMail("witness_prompt", false)).toBe(false);
    expect(shouldSendMail("witness_prompt", true)).toBe(true);
  });

  it("uses every classified fixed label somewhere", () => {
    const labels = new Set(used.map((u) => u.label));
    for (const l of [...OPTIONAL_MAIL_LABELS, ...TRANSACTIONAL_MAIL_LABELS]) expect(labels, l).toContain(l);
  });
});
