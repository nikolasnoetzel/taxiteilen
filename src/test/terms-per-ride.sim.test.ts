// AGB receipt-2, package C (P7, P17, P22) against the real edge functions:
// - the AGB version of a ride is fixed when the ride is created, and receipt
//   upload / "Ich habe keinen Beleg" only need consent to that version (P7);
// - the Checkout and the booking confirmation link the versioned AGB page and
//   show the fare share and the service fee on lines of their own (P7, P17);
// - create-ride refuses a creator who does not ride along (P22).
// Same harness as settlement-lifecycle.sim.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { World } from "./settlement-sim/world";
import { blindReadAndApprove, receiptBody, receiptRide, settle, uploadAndSubmit } from "./settlement-sim/scenario";

vi.mock("https://deno.land/std@0.190.0/http/server.ts", async () => {
  const { simGlobals } = await import("./settlement-sim/world");
  return { serve: (h: (req: Request) => Promise<Response>) => { simGlobals().serve = h; } };
});
vi.mock("https://esm.sh/stripe@18.5.0", async () => ({ default: (await import("./settlement-sim/world")).FakeStripe }));
vi.mock("@supabase/supabase-js", async () => ({ createClient: (await import("./settlement-sim/world")).fakeSupabaseClient }));
vi.mock("../../supabase/functions/_shared/mailer.ts", async (importOriginal) => {
  const actual = await importOriginal<{ EmailSendError: new (message: string, status: number, body: unknown) => Error }>();
  const { currentWorld } = await import("./settlement-sim/world");
  return {
    ...actual,
    sendEmail: async (mail: { to: string; subject: string; html: string; text: string; idempotencyKey?: string }) => {
      const w = currentWorld();
      const fail = w.takeMailFailure(mail.to);
      if (fail) throw new actual.EmailSendError(fail.message ?? `Resend ${fail.status}`, fail.status, null);
      return w.acceptMail(mail);
    },
  };
});

let w: World;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  w = await World.create();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const DEPARTURE = "2026-12-16T06:00:00.000Z";

/** Switches the world to AGB receipt-2 and books one ride under it (1 rider with `persons`). */
async function receipt2Ride(persons: number) {
  await w.enableReceiptModel();
  await w.setConfig("terms_version_receipt", "receipt-2");
  const initiator = w.user("Ina", { connect: "ready" });
  await w.ok("accept-terms", initiator, { version: "receipt-2" });
  const created = await w.ok("create-ride", initiator, {
    route_id: World.KIEL, direction: "to_hub", departure_at: DEPARTURE, seats_total: 4,
    num_persons: 1, receipt_duty_accepted: true, rides_along: true,
  });
  const ride = created.ride_group_id as string;
  const rider = w.user("Rita");
  await w.ok("accept-terms", rider, { version: "receipt-2" });
  const payment = await w.joinAndPay(ride, rider, persons);
  return { ride, initiator, rider, payment };
}

describe("AGB version per ride (P7)", () => {
  it("a new receipt ride stores the AGB version that applies when it is created", async () => {
    const r = await receiptRide(w, { riders: [1], stopAt: "booked" });
    expect(w.ride(r.ride).terms_version).toBe("receipt-1");
    // a later AGB version leaves the ride on its own version
    await w.setConfig("terms_version_receipt", "receipt-2");
    const again = await receiptRide(w, { riders: [1], stopAt: "booked", initiator: r.initiator, admin: r.admin, departure: "2026-12-17T06:00:00.000Z" })
      .catch((e: Error) => e);
    // the initiator has not accepted receipt-2 yet, so a new receipt ride needs the new version first
    expect(again).toBeInstanceOf(Error);
    expect(w.ride(r.ride).terms_version).toBe("receipt-1");
  });

  it("receipt upload only needs consent to the ride's version, not to a newer one", async () => {
    const r = await receiptRide(w, { riders: [1, 1] });
    expect(w.ride(r.ride).terms_version).toBe("receipt-1");
    await w.setConfig("terms_version_receipt", "receipt-2");
    // the initiator accepted receipt-1 only; before P7 this answered 409 terms_update_required
    const body = await uploadAndSubmit(w, r, { total: 15000 });
    expect(body).toBeTruthy();
    expect(w.settlement(r.ride).status).not.toBe("awaiting_receipt");
  });

  it("without consent to the ride's version (or a later one) the upload is refused", async () => {
    const r = await receiptRide(w, { riders: [1] });
    w.db.tables.terms_acceptances = w.db.table("terms_acceptances").filter((a) => a.user_id !== r.initiator);
    w.setTime(Date.parse(r.departure) + 2 * 60 * 60 * 1000);
    const refused = await w.call("submit-receipt", r.initiator, receiptBody(w, r, { total: 15000 }));
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe("terms_update_required");
    const noReceipt = await w.call("declare-no-receipt", r.initiator, { ride_group_id: r.ride, reason: "driver_no_receipt" });
    expect(noReceipt.status).toBe(409);
    expect(noReceipt.body.error).toBe("terms_update_required");
    expect(w.settlement(r.ride).status).toBe("awaiting_receipt");
  });

  it("\"Ich habe keinen Beleg\" also works under the ride's version after an AGB change", async () => {
    const r = await receiptRide(w, { riders: [1] });
    await w.setConfig("terms_version_receipt", "receipt-2");
    w.setTime(Date.parse(r.departure) + 2 * 60 * 60 * 1000);
    const res = await w.call("declare-no-receipt", r.initiator, { ride_group_id: r.ride, reason: "driver_no_receipt" });
    expect(res.status).toBe(200);
  });

  it("the AGB version of a ride cannot be changed afterwards", async () => {
    const r = await receiptRide(w, { riders: [1], stopAt: "booked" });
    const group = w.ride(r.ride);
    expect(() => w.db.updateRow("ride_groups", group, { terms_version: "receipt-2" })).toThrow();
    expect(w.ride(r.ride).terms_version).toBe("receipt-1");
  });
});

describe("Checkout and booking confirmation for an AGB receipt-2 ride (P7, P17)", () => {
  it("two positions for share and fee, the buffer apart, summing to the amount; consent links /agb/receipt-2", async () => {
    const { ride, rider, payment } = await receipt2Ride(2);
    expect(w.ride(ride).terms_version).toBe("receipt-2");
    const session = [...w.stripe.sessions.values()].filter((s) => s.metadata.ride_group_id === ride).pop()!;
    const items = session.params.line_items as Array<{ quantity: number; price_data: { unit_amount: number; product_data: { name: string } } }>;
    expect(items.map((i) => i.price_data.product_data.name)).toEqual([
      "Fahrtanteil für 2 Personen",
      "Servicegebühr TaxiTeilen, 15 %",
      expect.stringMatching(/Puffer/),
    ]);
    expect(items[0].price_data.unit_amount).toBe(payment.share_cents);
    expect(items[1].price_data.unit_amount).toBe(payment.fee_cents);
    expect(items.reduce((sum, i) => sum + i.price_data.unit_amount * i.quantity, 0)).toBe(payment.amount_cents);
    expect(session.amount_total).toBe(payment.amount_cents);
    expect(session.metadata.terms_version).toBe("receipt-2");
    const consent = session.params.custom_text?.terms_of_service_acceptance?.message as string;
    expect(consent).toContain("https://taxi-teilen.de/agb/receipt-2");
    expect(consent).toContain("AGB in der Fassung „receipt-2“");

    const confirmation = w.mailsTo(rider).find((m) => m.subject.startsWith("Du bist dabei"));
    expect(confirmation).toBeTruthy();
    expect(confirmation!.text).toContain("Fahrtanteil für 2 Personen");
    expect(confirmation!.text).toContain("Servicegebühr TaxiTeilen, 15 %");
    expect(confirmation!.text).toContain("https://taxi-teilen.de/agb/receipt-2");
    expect(confirmation!.html).toContain("https://taxi-teilen.de/agb/receipt-2");
    for (const m of w.mailbox) expect(m.text + m.subject).not.toMatch(/[\u2013\u2014]/);
  });

  it("a receipt-1 ride links the general AGB page (there is no frozen receipt-1 page)", async () => {
    const r = await receiptRide(w, { riders: [1], stopAt: "booked" });
    const session = [...w.stripe.sessions.values()].filter((s) => s.metadata.ride_group_id === r.ride).pop()!;
    const consent = session.params.custom_text?.terms_of_service_acceptance?.message as string;
    expect(consent).toContain("(https://taxi-teilen.de/agb)");
    expect(session.metadata.terms_version).toBe("receipt-1");
    const confirmation = w.mailsTo(r.riders[0]).find((m) => m.subject.startsWith("Du bist dabei"))!;
    expect(confirmation.text).toContain("Fahrtanteil für 1 Person");
    expect(confirmation.text).toContain("https://taxi-teilen.de/agb");
    expect(confirmation.text).not.toContain("/agb/receipt-");
  });

  it("the receipt and settlement mails show share and fee on lines of their own", async () => {
    const r = await receiptRide(w, { riders: [2, 1] });
    await uploadAndSubmit(w, r, { total: 15000 });
    const submitted = w.mailsTo(r.riders[0]).find((m) => m.subject.startsWith("Der Taxibeleg für deine Fahrt ist da"));
    expect(submitted).toBeTruthy();
    expect(submitted!.text).toContain("Fahrtanteil für 2 Personen");
    expect(submitted!.text).toContain("Servicegebühr TaxiTeilen, 15 %");
    await blindReadAndApprove(w, r, { amount: 15000 });
    await settle(w, r);
    expect(w.settlement(r.ride).status).toBe("settled");
    const result = w.mailsTo(r.riders[1]).find((m) => m.subject.startsWith("Deine Fahrt ist abgerechnet"));
    expect(result).toBeTruthy();
    expect(result!.text).toContain("Fahrtanteil für 1 Person");
    expect(result!.text).toContain("Servicegebühr TaxiTeilen, 15 %");
    const p = w.paymentOf(r.ride, r.riders[1]);
    expect(result!.text).toContain(`${(Number(p.final_share_cents) / 100).toFixed(2).replace(".", ",")}`);
  });
});

describe("the initiator rides along (P22)", () => {
  it("create-ride refuses without the checkbox and creates no ride", async () => {
    await w.enableReceiptModel();
    const initiator = w.user("Ina", { connect: "ready" });
    await w.ok("accept-terms", initiator, { version: "receipt-1" });
    const before = w.db.all("ride_groups").length;
    for (const ridesAlong of [undefined, false, "true"]) {
      const res = await w.call("create-ride", initiator, {
        route_id: World.KIEL, direction: "to_hub", departure_at: DEPARTURE, seats_total: 4, num_persons: 1,
        receipt_duty_accepted: true, ...(ridesAlong === undefined ? {} : { rides_along: ridesAlong }),
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("rides_along_required");
    }
    expect(w.db.all("ride_groups").length).toBe(before);
    const ok = await w.ok("create-ride", initiator, {
      route_id: World.KIEL, direction: "to_hub", departure_at: DEPARTURE, seats_total: 4, num_persons: 1,
      receipt_duty_accepted: true, rides_along: true,
    });
    expect(ok.ride_group_id).toBeTruthy();
  });
});
