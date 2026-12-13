// End-to-End-Simulation der Geld-Lebenszyklen (P1–P8) gegen den ECHTEN
// Orchestrierungscode aus supabase/functions/_shared/money.ts — Stripe und
// Postgres sind durch Fakes ersetzt (src/test/fakes.ts), die Regeln nicht.
//
// Nicht abgedeckt (braucht deployte Functions + echtes Stripe, siehe
// docs/stripe-setup.md Testprotokoll): Webhook-Signaturprüfung, Checkout-UI,
// RLS. Die Invarianten hier sind die aus docs/policies.md.
import { beforeEach, describe, expect, it } from "vitest";
import {
  dissolveGroup,
  dissolveRide,
  markChargebackLost,
  planPayout,
  refundAllGroupPayments,
  refundPayment,
  transferIdempotencyKey,
  transferShare,
  type PaymentRow,
} from "../../supabase/functions/_shared/money";
import { riderCharge, seatPriceCents } from "../../supabase/functions/_shared/pricing";
import { FakeDb, FakeStripe, seedGroup, seedRider } from "./fakes";

// Die Fakes erfüllen die benutzte Teilmenge der echten Client-Interfaces.
type Admin = Parameters<typeof refundPayment>[0];
type StripeLike = Parameters<typeof refundPayment>[1];

let db: FakeDb;
let stripe: FakeStripe;
const admin = () => db as unknown as Admin;
const s = () => stripe as unknown as StripeLike;

const payment = (payId: string): PaymentRow =>
  db.tables["payments"].find((p) => p.id === payId) as unknown as PaymentRow;

beforeEach(() => {
  db = new FakeDb();
  stripe = new FakeStripe();
});

describe("P1 — Mitfahrer storniert ≥24h: voller Refund (Anteil + Gebühr)", () => {
  it("erstattet den kompletten Betrag und markiert das Payment", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const c = riderCharge(3000, 1);
    const { payId, pi } = seedRider(db, stripe, groupId, { status: "paid", shareCents: c.share_cents, feeCents: c.fee_cents });

    await refundPayment(admin(), s(), payment(payId));

    expect(stripe.of("refunds.create")).toHaveLength(1);
    expect(stripe.of("refunds.create")[0].params.payment_intent).toBe(pi);
    expect(stripe.refundedCents).toBe(c.amount_cents); // 3450 — auch die Gebühr geht zurück
    expect(payment(payId).status).toBe("refunded");
  });

  it("ist idempotent: ein zweiter Aufruf erstattet nicht doppelt", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const c = riderCharge(3000, 1);
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: c.share_cents, feeCents: c.fee_cents });

    await refundPayment(admin(), s(), payment(payId));
    await refundPayment(admin(), s(), payment(payId)); // Status ist jetzt "refunded"

    expect(stripe.of("refunds.create")).toHaveLength(1);
  });

  it("fasst Payments ohne PaymentIntent nie an", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "requires_payment", shareCents: 3000, feeCents: 450 });

    await refundPayment(admin(), s(), payment(payId));
    expect(stripe.of("refunds.create")).toHaveLength(0);
  });
});

describe("Auszahlung — nur der Anteil wandert zum Initiator, die Gebühr bleibt", () => {
  it("transferiert share_cents mit source_transaction und schreibt transfers+payments", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3750 });
    const c = riderCharge(3750, 1); // Kiel↔HAM: 37,50 € + 15 % = 43,13 €
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: c.share_cents, feeCents: c.fee_cents });

    await transferShare(admin(), s(), payment(payId), "acct_ina");

    const call = stripe.of("transfers.create")[0];
    expect(call.params.amount).toBe(3750); // NICHT 4313 — Gebühr bleibt bei der Plattform
    expect(call.params.destination).toBe("acct_ina");
    expect(call.params.source_transaction).toBeTruthy();
    expect(call.params.transfer_group).toBe(groupId);
    expect(payment(payId).status).toBe("transferred");
    expect(db.tables["transfers"]).toHaveLength(1);
    expect(db.tables["transfers"][0]).toMatchObject({ payment_id: payId, amount_cents: 3750, status: "paid" });
  });

  it("P2/P3 — auch retained-Anteile gehen an den Initiator", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "retained", shareCents: 3000, feeCents: 450 });

    await transferShare(admin(), s(), payment(payId), "acct_ina");
    expect(stripe.transferredCents).toBe(3000);
  });

  it("Retry nach transfer_failed nutzt einen frischen Idempotency-Key", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });

    stripe.failNextTransfer = true;
    await expect(transferShare(admin(), s(), payment(payId), "acct_ina")).rejects.toThrow("balance_insufficient");
    const firstKey = stripe.of("transfers.create")[0].idempotencyKey!;

    // cron-payout markiert das Payment als transfer_failed und versucht es später erneut
    db.tables["payments"].find((p) => p.id === payId)!.status = "transfer_failed";
    await transferShare(admin(), s(), payment(payId), "acct_ina");
    const secondKey = stripe.of("transfers.create")[1].idempotencyKey!;

    expect(firstKey).toBe(`transfer-${payId}`);
    expect(secondKey).not.toBe(firstKey);
    expect(secondKey.startsWith(`transfer-${payId}-r`)).toBe(true);
    expect(payment(payId).status).toBe("transferred");
  });
});

describe("Auflösung (P4-Ablauf, P5, P6, P7) — dissolveGroup", () => {
  it("erstattet paid UND retained, beendet offene Checkouts, cancelt Gruppe + Memberships, mailt", async () => {
    const { groupId, initiatorId } = seedGroup(db, { seatPriceCents: 3000 });
    const c = riderCharge(3000, 1);
    const paid = seedRider(db, stripe, groupId, { status: "paid", shareCents: c.share_cents, feeCents: c.fee_cents, name: "Paula Paid" });
    const retained = seedRider(db, stripe, groupId, { status: "retained", shareCents: c.share_cents, feeCents: c.fee_cents, name: "Rolf Retained" });
    const open = seedRider(db, stripe, groupId, { status: "requires_payment", shareCents: c.share_cents, feeCents: c.fee_cents, name: "Olga Offen" });

    const refunded = await dissolveGroup(admin(), s(), groupId, "initiator_cancelled_late");

    // Geld: beide eingezogenen Zahlungen komplett zurück — Einbehaltenes steht
    // dem Initiator nur zu, wenn die Fahrt stattfindet (docs/policies.md).
    expect(refunded.map((p) => p.id).sort()).toEqual([paid.payId, retained.payId].sort());
    expect(stripe.refundedCents).toBe(2 * c.amount_cents);
    expect(stripe.transferredCents).toBe(0);
    // Offene Session wird aktiv beendet (Race-Schutz)
    expect(stripe.of("checkout.sessions.expire")).toHaveLength(1);
    // Zustand
    expect(db.tables["ride_groups"][0].status).toBe("cancelled");
    expect(db.tables["ride_groups"][0].cancel_reason).toBe("initiator_cancelled_late");
    const memStatuses = Object.fromEntries(db.tables["memberships"].map((m) => [m.user_id, m.status]));
    expect(memStatuses[initiatorId]).toBe("cancelled_free");
    expect(memStatuses[paid.userId]).toBe("cancelled_free");
    expect(memStatuses[open.userId]).toBe("cancelled_free");
    // retained-Membership (cancelled_late) bleibt historisch unverändert
    expect(memStatuses[retained.userId]).toBe("cancelled_late");
    // Mails: alle Live-Mitglieder + alle Erstatteten (ohne Doppel)
    const recipients = db.emails.map((e) => e.to).sort();
    expect(db.emails.every((e) => e.label === "ride_dissolved")).toBe(true);
    expect(new Set(recipients).size).toBe(recipients.length);
    expect(recipients).toContain("ina@example.com");
    expect(recipients).toContain(`${retained.userId}@example.com`);
  });

  it("Geld-Erhaltung: eingenommen = erstattet + transferiert + verbleibende Gebühren", async () => {
    const seat = seatPriceCents(15000, 4); // 3750
    const { groupId } = seedGroup(db, { seatPriceCents: seat });
    const c1 = riderCharge(seat, 1);
    const c2 = riderCharge(seat, 2);
    const r1 = seedRider(db, stripe, groupId, { status: "paid", shareCents: c1.share_cents, feeCents: c1.fee_cents });
    const r2 = seedRider(db, stripe, groupId, { status: "paid", shareCents: c2.share_cents, feeCents: c2.fee_cents });
    const r3 = seedRider(db, stripe, groupId, { status: "retained", shareCents: c1.share_cents, feeCents: c1.fee_cents });
    const totalIn = c1.amount_cents + c2.amount_cents + c1.amount_cents;

    // r1 storniert rechtzeitig (P1), Fahrt findet statt, r2+r3-Anteile werden ausgezahlt
    await refundPayment(admin(), s(), payment(r1.payId));
    await transferShare(admin(), s(), payment(r2.payId), "acct_ina");
    await transferShare(admin(), s(), payment(r3.payId), "acct_ina");

    const feesKept = c2.fee_cents + c1.fee_cents; // Gebühren der nicht erstatteten Zahlungen
    expect(stripe.refundedCents + stripe.transferredCents + feesKept).toBe(totalIn);
    // Und: die Plattform behält exakt 15 % der ausgezahlten Anteile als Gebühr
    expect(feesKept).toBe(Math.round(c2.share_cents * 0.15) + Math.round(c1.share_cents * 0.15));
  });

  it("refundAllGroupPayments lässt bereits transferierte Zahlungen unangetastet", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    seedRider(db, stripe, groupId, { status: "transferred", shareCents: 3000, feeCents: 450 });
    const refunded = await refundAllGroupPayments(admin(), s(), groupId);
    expect(refunded).toHaveLength(0);
    expect(stripe.of("refunds.create")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Geld bewegt sich höchstens einmal — auch bei verlorenen Antworten, Retries,
// DB-Fehlern und Rennen mit anderen Flows.
// ---------------------------------------------------------------------------

const setPayment = (payId: string, patch: Record<string, unknown>) =>
  Object.assign(db.tables["payments"].find((p) => p.id === payId)!, patch);
const setMembership = (memId: string, patch: Record<string, unknown>) =>
  Object.assign(db.tables["memberships"].find((m) => m.id === memId)!, patch);
const group = () => db.tables["ride_groups"][0];

describe("Auszahlung — nie zweimal (verlorene Antwort, Retries)", () => {
  it("verlorene Antwort: der Retry findet den Transfer bei Stripe und legt keinen zweiten an", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });

    stripe.loseNextTransferResponse = true;
    await expect(transferShare(admin(), s(), payment(payId), "acct_ina")).rejects.toThrow("socket hang up");
    // cron-payout markiert transfer_failed (Trigger setzt updated_at)
    setPayment(payId, { status: "transfer_failed", updated_at: "2026-12-11T10:15:00.000Z" });

    const outcome = await transferShare(admin(), s(), payment(payId), "acct_ina");

    expect(outcome).toBe("recovered");
    expect(stripe.of("transfers.create")).toHaveLength(1);
    expect(stripe.transferredCents).toBe(3000);
    expect(payment(payId).status).toBe("transferred");
    expect(db.tables["transfers"]).toHaveLength(1);
    expect(db.tables["transfers"][0]).toMatchObject({
      payment_id: payId, stripe_transfer_id: stripe.transferLedger[0].id, amount_cents: 3000, status: "paid",
    });
  });

  it("Idempotency-Key: gleicher Zeilenstand → gleicher Key, jeder neue Fehlversuch → neuer Key", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });

    const row = (patch: Partial<PaymentRow>) => ({ ...payment(payId), ...patch }) as PaymentRow;
    const a = row({ status: "transfer_failed", updated_at: "2026-12-11T10:15:00.000Z" });
    expect(transferIdempotencyKey(row({ status: "paid" }))).toBe(`transfer-${payId}`);
    expect(transferIdempotencyKey(a)).toBe(transferIdempotencyKey({ ...a })); // parallele Läufe: Stripe dedupliziert
    expect(transferIdempotencyKey(a)).not.toBe(
      transferIdempotencyKey(row({ status: "transfer_failed", updated_at: "2026-12-11T10:30:00.000Z" })),
    );

    // Ende-zu-Ende: zwei 4xx hintereinander (Stripe spielt sie je Key 24 h erneut ab),
    // der dritte Versuch geht durch — genau ein Transfer.
    stripe.failNextTransfer = true;
    await expect(transferShare(admin(), s(), payment(payId), "acct_ina")).rejects.toThrow("balance_insufficient");
    setPayment(payId, { status: "transfer_failed", updated_at: "2026-12-11T10:15:00.000Z" });
    stripe.failNextTransfer = true;
    await expect(transferShare(admin(), s(), payment(payId), "acct_ina")).rejects.toThrow("balance_insufficient");
    // derselbe Zeilenstand (z. B. das transfer_failed-Update ging schief): gecachter Fehler, kein neuer Transfer
    await expect(transferShare(admin(), s(), payment(payId), "acct_ina")).rejects.toThrow("balance_insufficient");
    setPayment(payId, { updated_at: "2026-12-11T10:30:00.000Z" });
    expect(await transferShare(admin(), s(), payment(payId), "acct_ina")).toBe("created");

    const keys = stripe.of("transfers.create").map((c) => c.idempotencyKey);
    expect(new Set(keys).size).toBe(3);
    expect(stripe.transferLedger).toHaveLength(1);
    expect(stripe.transferredCents).toBe(3000);
  });

  it("überweist nichts, wenn das Payment sich seit dem Lesen geändert hat (z. B. Erstattung dazwischen)", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const stale = { ...payment(payId) } as PaymentRow; // so hat cron-payout es gelesen
    setPayment(payId, { status: "refunded" }); // charge.refunded kam dazwischen

    expect(await transferShare(admin(), s(), stale, "acct_ina")).toBe("skipped");
    expect(stripe.of("transfers.create")).toHaveLength(0);
    expect(stripe.transferredCents).toBe(0);
  });

  it("DB-Fehler beim Verbuchen wirft — der nächste Lauf verbucht den vorhandenen Transfer statt neu zu zahlen", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });

    db.failNext("payments", "update");
    await expect(transferShare(admin(), s(), payment(payId), "acct_ina")).rejects.toThrow(/transferred failed/);
    expect(payment(payId).status).toBe("paid");

    expect(await transferShare(admin(), s(), payment(payId), "acct_ina")).toBe("recovered");
    expect(stripe.transferLedger).toHaveLength(1);
    expect(payment(payId).status).toBe("transferred");
  });

  it("DB-Fehler beim transfers-Upsert wirft ebenfalls (kein stilles Verschlucken)", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });

    db.failNext("transfers", "upsert");
    await expect(transferShare(admin(), s(), payment(payId), "acct_ina")).rejects.toThrow(/transfers upsert failed/);
    expect(await transferShare(admin(), s(), payment(payId), "acct_ina")).toBe("recovered");
    expect(stripe.transferLedger).toHaveLength(1);
  });
});

describe("transfer_failed bei Erstattung (P7/P8): erst bei Stripe nachsehen", () => {
  it("ohne Transfer bei Stripe: wird voll erstattet", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    setPayment(payId, { status: "transfer_failed" });

    const result = await refundPayment(admin(), s(), payment(payId));

    expect(result.outcome).toBe("refunded");
    expect(stripe.of("transfers.list").length).toBeGreaterThan(0);
    expect(stripe.refundedCents).toBe(3450);
    expect(payment(payId).status).toBe("refunded");
  });

  it("mit Transfer bei Stripe (verlorene Antwort): KEINE Erstattung, als transferred verbucht", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    stripe.loseNextTransferResponse = true;
    await expect(transferShare(admin(), s(), payment(payId), "acct_ina")).rejects.toThrow();
    setPayment(payId, { status: "transfer_failed" });

    const result = await refundPayment(admin(), s(), payment(payId));

    expect(result).toEqual({ outcome: "already_transferred", transferId: stripe.transferLedger[0].id });
    expect(stripe.of("refunds.create")).toHaveLength(0);
    expect(payment(payId).status).toBe("transferred");
    expect(db.tables["transfers"][0]).toMatchObject({ payment_id: payId, status: "paid" });
  });

  it("Auflösung erstattet transfer_failed ohne Transfer und meldet gefundene Transfers, statt zu erstatten", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const lost = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const failed = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    stripe.loseNextTransferResponse = true;
    await expect(transferShare(admin(), s(), payment(lost.payId), "acct_ina")).rejects.toThrow();
    setPayment(lost.payId, { status: "transfer_failed" });
    setPayment(failed.payId, { status: "transfer_failed" });
    group().status = "locked";

    const result = await dissolveRide(admin(), s(), groupId, "platform_dissolved");

    expect(result.refunded.map((p) => p.id)).toEqual([failed.payId]);
    expect(result.alreadyTransferred.map((p) => p.id)).toEqual([lost.payId]);
    expect(stripe.refundedCents).toBe(3450); // nur die eine — die andere ist beim Initiator
    expect(stripe.transferredCents).toBe(3000);
    expect(payment(lost.payId).status).toBe("transferred");
  });
});

describe("refundPayment — Fehler nach der Erstattung", () => {
  it("DB-Fehler beim Verbuchen wirft; der Retry bekommt mit demselben Key dieselbe Erstattung", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });

    db.failNext("payments", "update");
    await expect(refundPayment(admin(), s(), payment(payId))).rejects.toThrow(/update after refund failed/);
    expect(payment(payId).status).toBe("paid");

    await refundPayment(admin(), s(), payment(payId));
    const keys = stripe.of("refunds.create").map((c) => c.idempotencyKey);
    expect(keys).toEqual([`refund-${payId}`, `refund-${payId}`]);
    expect(stripe.refundedCents).toBe(3450);
    expect(payment(payId).status).toBe("refunded");
  });

  it("charge_already_refunded (Key nach 24 h abgelaufen): wird als refunded verbucht", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId, pi } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    stripe.refundErrors.set(pi!, "charge_already_refunded");

    expect(await refundPayment(admin(), s(), payment(payId))).toEqual({ outcome: "refunded", refundId: null });
    expect(payment(payId).status).toBe("refunded");
  });

  it("erstattet nie aus einer veralteten Zeile: inzwischen ausgezahltes Geld bleibt unangetastet", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const stale = { ...payment(payId) } as PaymentRow;
    setPayment(payId, { status: "transferred" });

    expect(await refundPayment(admin(), s(), stale)).toEqual({ outcome: "skipped", reason: "status_changed" });
    expect(stripe.of("refunds.create")).toHaveLength(0);
    expect(payment(payId).status).toBe("transferred");
  });

  it("erstattet aus einer veralteten 'paid'-Zeile, die inzwischen transfer_failed ist, erst nach dem Blick zu Stripe", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const stale = { ...payment(payId) } as PaymentRow;
    stripe.loseNextTransferResponse = true;
    await expect(transferShare(admin(), s(), payment(payId), "acct_ina")).rejects.toThrow();
    setPayment(payId, { status: "transfer_failed" });

    expect((await refundPayment(admin(), s(), stale)).outcome).toBe("already_transferred");
    expect(stripe.of("refunds.create")).toHaveLength(0);
  });
});

describe("Auflösung: erst stornieren, dann Geld bewegen", () => {
  it("die Fahrt ist storniert, bevor die erste Erstattung läuft (ein Checkout, der jetzt durchgeht, trifft den Webhook-Backstop)", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    seedRider(db, stripe, groupId, { status: "retained", shareCents: 3000, feeCents: 450 });
    const seen: unknown[] = [];
    stripe.onRefund = () => {
      seen.push(group().status);
      // Mitglieder sind ebenfalls schon frei: der Webhook kann keinen Sitz mehr aktivieren
      seen.push(...db.tables["memberships"].filter((m) => ["active", "pending_payment"].includes(m.status as string)));
    };

    await dissolveGroup(admin(), s(), groupId, "initiator_cancelled");

    expect(seen).toEqual(["cancelled", "cancelled"]);
  });

  it("eine Übernahme, die das Rennen gewonnen hat, wird nicht aufgelöst (fromStatuses)", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    group().status = "open"; // takeover-initiator war schneller als cron-lock-rides

    const result = await dissolveRide(admin(), s(), groupId, "takeover_expired", { fromStatuses: ["initiator_needed"] });

    expect(result.blockedBy).toBe("open");
    expect(group().status).toBe("open");
    expect(stripe.of("refunds.create")).toHaveLength(0);
    expect(db.emails).toHaveLength(0);
  });

  it("eine ausgezahlte (completed) Fahrt wird nie aufgelöst", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    seedRider(db, stripe, groupId, { status: "transferred", shareCents: 3000, feeCents: 450 });
    group().status = "completed";

    const result = await dissolveRide(admin(), s(), groupId, "platform_dissolved");
    expect(result.blockedBy).toBe("completed");
    expect(group().status).toBe("completed");
  });

  it("eine fehlgeschlagene Erstattung hält die anderen nicht auf; der zweite Aufruf erledigt den Rest ohne zweite Mailrunde", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const a = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const b = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    stripe.refundErrors.set(a.pi!, "api_error");

    const first = await dissolveRide(admin(), s(), groupId, "initiator_cancelled");
    expect(first.cancelledNow).toBe(true);
    expect(first.refunded.map((p) => p.id)).toEqual([b.payId]);
    expect(first.failed.map((f) => [f.payment.id, f.chargeDisputed])).toEqual([[a.payId, false]]);
    // a bekommt die Mail trotzdem — mit Betrag, die Erstattung holt der Sweep nach
    const mailsAfterFirst = db.emails.length;
    expect(db.emails.map((e) => e.to)).toContain(`${a.userId}@example.com`);

    stripe.refundErrors.delete(a.pi!);
    const second = await dissolveRide(admin(), s(), groupId, "initiator_cancelled");
    expect(second.cancelledNow).toBe(false);
    expect(second.refunded.map((p) => p.id)).toEqual([a.payId]);
    expect(stripe.refundedCents).toBe(2 * 3450);
    expect(db.emails).toHaveLength(mailsAfterFirst);
  });

  it("der kompatible dissolveGroup wirft bei fehlgeschlagener Erstattung nicht (Fahrt ist storniert, der Sweep erstattet)", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const a = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    stripe.refundErrors.set(a.pi!, "charge_disputed");

    await expect(dissolveGroup(admin(), s(), groupId, "initiator_cancelled")).resolves.toEqual([]);
    expect(group().status).toBe("cancelled");
    expect(payment(a.payId).status).toBe("paid"); // bleibt für Chargeback-Entscheidung / Sweep
  });

  it("refundAllGroupPayments wirft nach dem Versuch ALLER Erstattungen, wenn eine fehlschlug", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const a = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const b = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    stripe.refundErrors.set(a.pi!, "api_error");

    await expect(refundAllGroupPayments(admin(), s(), groupId)).rejects.toThrow(/1 refund\(s\) failed/);
    expect(payment(b.payId).status).toBe("refunded");
  });

  it("skipMailTo: Melder und Initiator bekommen ihre Entscheidungs-Mail statt ride_dissolved", async () => {
    const { groupId, initiatorId } = seedGroup(db, { seatPriceCents: 3000 });
    const reporter = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const other = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });

    await dissolveRide(admin(), s(), groupId, "platform_dissolved", { skipMailTo: [initiatorId, reporter.userId] });

    const recipients = db.emails.map((e) => e.to);
    expect(recipients).toEqual([`${other.userId}@example.com`]);
    expect(stripe.refundedCents).toBe(2 * 3450); // Geld geht trotzdem an alle
  });

  it("DB-Fehler beim Lesen der Zahlungen wirft (kein stilles 'nichts zu erstatten')", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    db.failNext("payments", "select");

    await expect(dissolveRide(admin(), s(), groupId, "initiator_cancelled")).rejects.toThrow(/payments lookup failed/);
    // Die Fahrt ist storniert: alle Mitglieder erfahren es trotzdem sofort (ohne Betrag) …
    expect(db.emails.map((e) => e.label)).toEqual(["ride_dissolved", "ride_dissolved"]);
    // … und der Retry (oder der Sweep) erstattet, ohne zweite Mailrunde
    await dissolveRide(admin(), s(), groupId, "initiator_cancelled");
    expect(stripe.refundedCents).toBe(3450);
    expect(db.emails).toHaveLength(2);
  });
});

describe("Kartenrückbuchung verloren — markieren statt erstatten", () => {
  it("paid → refunded ohne Stripe-Erstattung; cron-payout plant den Anteil nicht mehr ein", async () => {
    const { groupId, initiatorId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });

    expect(await markChargebackLost(admin(), s(), payment(payId))).toBe("marked");
    expect(payment(payId).status).toBe("refunded");
    expect(stripe.of("refunds.create")).toHaveLength(0);
    expect((await planPayout(admin(), groupId, initiatorId)).payable).toHaveLength(0);
    // Wiederholung (z. B. nach fehlgeschlagenem Dispute-Update)
    expect(await markChargebackLost(admin(), s(), payment(payId))).toBe("already_closed");
  });

  it("bereits ausgezahlt: ändert nichts und meldet es", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "transferred", shareCents: 3000, feeCents: 450 });
    expect(await markChargebackLost(admin(), s(), payment(payId))).toBe("already_transferred");
    expect(payment(payId).status).toBe("transferred");
  });

  it("transfer_failed mit Transfer bei Stripe: als transferred verbucht, nicht als erstattet", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    stripe.loseNextTransferResponse = true;
    await expect(transferShare(admin(), s(), payment(payId), "acct_ina")).rejects.toThrow();
    setPayment(payId, { status: "transfer_failed" });

    expect(await markChargebackLost(admin(), s(), payment(payId))).toBe("already_transferred");
    expect(payment(payId).status).toBe("transferred");
  });
});

describe("Auszahlungsregel (payoutBlocker / planPayout) — eine Regel für cron-payout und Dispute-Mails", () => {
  it("zahlt nur, was dem Initiator zusteht", async () => {
    const { groupId, initiatorId } = seedGroup(db, { seatPriceCents: 3000 });
    const active = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const lateRetained = seedRider(db, stripe, groupId, { status: "retained", shareCents: 3000, feeCents: 450 });
    const latePaid = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    setMembership(latePaid.memId, { status: "cancelled_late" });
    const free = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    setMembership(free.memId, { status: "cancelled_free" });
    const noShow = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    setMembership(noShow.memId, { status: "no_show" });
    // P4: ein Mitfahrer hat übernommen, seine Erstattung steht noch aus
    const taker = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    setMembership(taker.memId, { role: "initiator" });
    group().initiator_id = taker.userId;

    const plan = await planPayout(admin(), groupId, taker.userId);

    expect(plan.payable.map((p) => p.id).sort()).toEqual([active.payId, lateRetained.payId, noShow.payId].sort());
    const reasons = Object.fromEntries(plan.blocked.map((b) => [b.payment.id, b.reason]));
    expect(reasons).toEqual({
      [latePaid.payId]: "paid_after_late_cancel",
      [free.payId]: "membership_cancelled_free",
      [taker.payId]: "initiator_own_payment",
    });
    expect(initiatorId).not.toBe(taker.userId);
  });

  it("ein DB-Fehler ist nie 'nichts offen'", async () => {
    const { groupId, initiatorId } = seedGroup(db, { seatPriceCents: 3000 });
    seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    db.failNext("memberships", "select");
    await expect(planPayout(admin(), groupId, initiatorId)).rejects.toThrow(/memberships lookup failed/);
  });
});

// ---------------------------------------------------------------------------
// Review-Runde: ausgezahlte Anteile (auch unverbuchte) und zurückgebuchte
// Transfers — die Entscheidung bleibt beim Admin, bis Stripe zeigt, dass das
// Geld wieder bei der Plattform liegt.
// ---------------------------------------------------------------------------

/** Ein Transfer, der bei Stripe steht, aber nie in der DB verbucht wurde (Absturz nach transfers.create). */
const unrecordedTransfer = async (groupId: string, payId: string, amount = 3000) =>
  (await stripe.transfers.create(
    { amount, destination: "acct_ina", transfer_group: groupId, metadata: { payment_id: payId } },
    { idempotencyKey: `transfer-${payId}` },
  )) as { id: string };

describe("Erstattung nach dem Auszahlungstermin (checkTransfers)", () => {
  it("Wiederholung/Doppelklick nach transfer_exists: ein als transferred verbuchter Anteil wird nicht still übergangen", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    stripe.loseNextTransferResponse = true;
    await expect(transferShare(admin(), s(), payment(payId), "acct_ina")).rejects.toThrow();
    setPayment(payId, { status: "transfer_failed" });

    // 1. Klick: Transfer gefunden, verbucht, nichts erstattet
    expect((await refundPayment(admin(), s(), payment(payId), { checkTransfers: true })).outcome).toBe("already_transferred");
    expect(payment(payId).status).toBe("transferred");
    // 2. Klick: derselbe Befund — kein "nichts mehr offen", kein Refund
    expect(await refundPayment(admin(), s(), payment(payId), { checkTransfers: true })).toEqual({
      outcome: "already_transferred", transferId: stripe.transferLedger[0].id,
    });
    // ohne checkTransfers (Vor-Abfahrt-Pfade) bleibt 'transferred' ohnehin unantastbar
    expect((await refundPayment(admin(), s(), payment(payId))).outcome).toBe("skipped");
    expect(stripe.of("refunds.create")).toHaveLength(0);
    expect(stripe.transferredCents + stripe.refundedCents).toBe(3000);
  });

  it("nach vollständiger Rückbuchung des Transfers erstattet dieselbe Entscheidung den Mitfahrer", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    await transferShare(admin(), s(), payment(payId), "acct_ina");
    stripe.reverseTransfer(stripe.transferLedger[0].id);

    const result = await refundPayment(admin(), s(), payment(payId), { checkTransfers: true });

    expect(result.outcome).toBe("refunded");
    expect(payment(payId).status).toBe("refunded");
    expect(db.tables["transfers"][0]).toMatchObject({ payment_id: payId, status: "reversed" });
    // Geld-Erhaltung: Mitfahrer hat alles zurück, Initiator nichts, Plattform nichts
    expect(stripe.refundedCents).toBe(3450);
    expect(stripe.transferredCents).toBe(0);
  });

  it("transfer_failed mit zurückgebuchtem Transfer: wird erstattet statt für immer 'beim Initiator' zu gelten", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    stripe.loseNextTransferResponse = true;
    await expect(transferShare(admin(), s(), payment(payId), "acct_ina")).rejects.toThrow();
    setPayment(payId, { status: "transfer_failed" });
    stripe.reverseTransfer(stripe.transferLedger[0].id);

    expect((await refundPayment(admin(), s(), payment(payId))).outcome).toBe("refunded");
    expect(stripe.refundedCents).toBe(3450);
    expect(stripe.transferredCents).toBe(0);
  });

  it("unverbuchter Transfer hinter einer 'paid'-Zeile (Absturz nach transfers.create): keine Erstattung, verbucht", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const transfer = await unrecordedTransfer(groupId, payId);

    expect(await refundPayment(admin(), s(), payment(payId), { checkTransfers: true })).toEqual({
      outcome: "already_transferred", transferId: transfer.id,
    });
    expect(payment(payId).status).toBe("transferred");
    expect(stripe.of("refunds.create")).toHaveLength(0);
  });

  it("Auflösung mit checkTransfers: stehender Transfer → gemeldet, zurückgebuchter → erstattet", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const standing = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const reversed = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const held = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    await transferShare(admin(), s(), payment(standing.payId), "acct_ina");
    await transferShare(admin(), s(), payment(reversed.payId), "acct_ina");
    stripe.reverseTransfer(stripe.transferLedger[1].id);
    group().status = "locked";

    const result = await dissolveRide(admin(), s(), groupId, "platform_dissolved", { checkTransfers: true });

    expect(result.alreadyTransferred.map((p) => p.id)).toEqual([standing.payId]);
    expect(result.refunded.map((p) => p.id).sort()).toEqual([reversed.payId, held.payId].sort());
    expect(payment(standing.payId).status).toBe("transferred");
    expect(stripe.refundedCents).toBe(2 * 3450);
    expect(stripe.transferredCents).toBe(3000);
  });

  it("Rückbuchung verloren: unverbuchter Transfer → already_transferred; nach Transfer-Rückbuchung → markiert", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const transfer = await unrecordedTransfer(groupId, payId);

    expect(await markChargebackLost(admin(), s(), payment(payId))).toBe("already_transferred");
    expect(payment(payId).status).toBe("transferred");

    stripe.reverseTransfer(transfer.id);
    expect(await markChargebackLost(admin(), s(), payment(payId))).toBe("marked");
    expect(payment(payId).status).toBe("refunded");
    expect(stripe.of("refunds.create")).toHaveLength(0); // die Bank hat erstattet, nicht wir
  });
});

describe("Auszahlung — Rennen während der Transfer-Suche", () => {
  it("eine Erstattung, die während transfers.list landet, wird nicht zusätzlich ausgezahlt", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const { payId } = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    stripe.onTransferList = () => setPayment(payId, { status: "refunded" }); // charge.refunded kam dazwischen

    expect(await transferShare(admin(), s(), payment(payId), "acct_ina")).toBe("skipped");
    expect(stripe.of("transfers.create")).toHaveLength(0);
  });
});

describe("Übernahme (P4) — eigener Beitrag des neuen Initiators", () => {
  it("auch ohne Rollenwechsel (role bleibt 'rider') wird der eigene Beitrag nie ausgezahlt", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    const taker = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    const other = seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    group().initiator_id = taker.userId; // Claim ging durch, Rollenwechsel schlug fehl

    const plan = await planPayout(admin(), groupId, taker.userId);

    expect(plan.payable.map((p) => p.id)).toEqual([other.payId]);
    expect(plan.blocked.map((b) => [b.payment.id, b.reason])).toEqual([[taker.payId, "initiator_own_payment"]]);
  });

  it("eine abgelaufene Übernahme löst eine gerade noch übernommene Fahrt nicht auf", async () => {
    const { groupId } = seedGroup(db, { seatPriceCents: 3000 });
    seedRider(db, stripe, groupId, { status: "paid", shareCents: 3000, feeCents: 450 });
    group().status = "open"; // takeover-initiator hat im letzten Moment übernommen

    // cron-lock-rides ruft dissolveGroup ohne fromStatuses auf
    expect(await dissolveGroup(admin(), s(), groupId, "takeover_expired")).toEqual([]);
    expect(group().status).toBe("open");
    expect(stripe.of("refunds.create")).toHaveLength(0);
    expect(db.emails).toHaveLength(0);
  });
});
