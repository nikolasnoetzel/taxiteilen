// join-ride Checkout content (spec C.1). Fixed rides must get exactly the
// line item they got before the receipt model; receipt rides show the amount
// charged today first (N.1), share, service fee and buffer on lines of their
// own (AGB § 7 Abs. 7, P17) and the AGB consent with the ride's version (P7).
import { describe, expect, it } from "vitest";
import {
  BUFFER_LINE_DESCRIPTION,
  BUFFER_LINE_NAME,
  checkoutContent,
  receiptSubmitMessage,
  receiptTermsMessage,
  receiptTermsMessageV2,
  SERVICE_FEE_LINE_DESCRIPTION,
} from "../../supabase/functions/_shared/stripe-checkout";
import { settlementTerms, upfrontCharge } from "../../supabase/functions/_shared/settlement";
import { riderCharge } from "../../supabase/functions/_shared/pricing";

const ROUTE = "Kiel → Hamburg Airport";
const SITE = "https://taxi-teilen.de";

/**
 * The line item join-ride built before this stage (copied from the previous
 * join-ride/index.ts), with the one intended change: the product name uses a
 * colon instead of an em dash (copy rule, merge onto the live branch).
 */
function legacyLineItem(routeName: string, productPersons: number, amountCents: number, free: boolean) {
  const cancelNote = free
    ? "Kostenlose Stornierung bis 24h vor Abfahrt."
    : "Weniger als 24h bis zur Abfahrt: bei Stornierung wird der Betrag einbehalten.";
  return {
    price_data: {
      currency: "eur",
      product_data: {
        name: `TaxiTeilen: ${routeName}`,
        description: `Fester Anteil für ${productPersons} Person${productPersons > 1 ? "en" : ""} inkl. 15% Servicegebühr. ${cancelNote}`,
      },
      unit_amount: amountCents,
    },
    quantity: 1,
  };
}

// Rules version 1 rides (10 % buffer, cap): Checkout as it was built.
function receiptInput(persons: number, free = true) {
  const terms = settlementTerms(15000, 4, 15, 10, { rulesVersion: 1 });
  const c = upfrontCharge(terms, persons);
  return {
    model: "receipt" as const, routeName: ROUTE, persons, amountCents: c.amount_cents, shareCents: c.share_cents,
    feeCents: c.fee_cents, bufferCents: c.buffer_cents, feePct: 15, freeCancellation: free, siteUrl: SITE,
  };
}

describe("fixed rides: unchanged Checkout", () => {
  for (const persons of [1, 2, 3]) {
    for (const free of [true, false]) {
      it(`${persons} person(s), free cancellation ${free}`, () => {
        const c = riderCharge(3750, persons);
        const content = checkoutContent({
          model: "fixed", routeName: ROUTE, persons, amountCents: c.amount_cents, shareCents: c.share_cents,
          feeCents: c.fee_cents, bufferCents: 0, feePct: 15, freeCancellation: free, siteUrl: SITE,
        });
        expect(JSON.stringify(content.line_items)).toBe(JSON.stringify([legacyLineItem(ROUTE, persons, c.amount_cents, free)]));
        expect(content.custom_text).toBeUndefined();
        expect(content.consent_collection).toBeUndefined();
        expect(content.locale).toBeUndefined();
        expect(content.extraMetadata).toEqual({});
      });
    }
  }
});

describe("receipt rides (C.1): Kiel, Richtpreis 150 EUR, 4 seats", () => {
  it("one person: 37,50 share + 5,63 fee at the Richtpreis plus 4,31 buffer = 47,44 today, three lines (P17)", () => {
    const content = checkoutContent(receiptInput(1));
    expect(content.line_items.map((l) => l.price_data.unit_amount)).toEqual([3750, 563, 431]);
    expect(content.line_items.reduce((s, l) => s + l.price_data.unit_amount * l.quantity, 0)).toBe(4744);
    expect(content.line_items[0].price_data.product_data.name).toBe("Fahrtanteil für 1 Person");
    expect(content.line_items[0].price_data.product_data.description).toBe(
      `${ROUTE}. Dein Anteil an den Taxikosten am Richtpreis, den du dem Initiator der Fahrt schuldest. ` +
        "Kostenlose Stornierung bis 24 Stunden vor Abfahrt.",
    );
    expect(content.line_items[1].price_data.product_data)
      .toEqual({ name: "Servicegebühr TaxiTeilen, 15 %", description: SERVICE_FEE_LINE_DESCRIPTION });
    expect(content.line_items[2].price_data.product_data).toEqual({ name: BUFFER_LINE_NAME, description: BUFFER_LINE_DESCRIPTION });
    expect(content.extraMetadata).toEqual({ settlement_model: "receipt" });
    expect(content.consent_collection).toEqual({ terms_of_service: "required" });
    expect(content.locale).toBe("de");
  });

  it("the amount charged today comes first in the text above the pay button (N.1)", () => {
    const msg = checkoutContent(receiptInput(1)).custom_text!.submit.message;
    expect(msg.startsWith("Heute zahlst du 47,44")).toBe(true);
    expect(msg).toContain("4,31");
    expect(msg).toContain("Kostet das Taxi den Richtpreis, zahlst du am Ende 43,13");
    expect(msg.indexOf("47,44")).toBeLessThan(msg.indexOf("43,13"));
  });

  it("two persons: 94,88 today", () => {
    const content = checkoutContent(receiptInput(2, false));
    expect(content.line_items.map((l) => l.price_data.unit_amount)).toEqual([7500, 1125, 863]);
    expect(content.line_items[0].price_data.product_data.name).toBe("Fahrtanteil für 2 Personen");
    expect(content.line_items[1].price_data.product_data.name).toBe("Servicegebühr TaxiTeilen, 15 %");
    expect(content.line_items[0].price_data.product_data.description).toContain("nach dem Taxibeleg ab");
    expect(content.custom_text!.submit.message.startsWith("Heute zahlst du 94,88")).toBe(true);
  });

  it("AGB consent links § 5", () => {
    expect(checkoutContent(receiptInput(1)).custom_text!.terms_of_service_acceptance.message)
      .toBe("Ich akzeptiere die [AGB](https://taxi-teilen.de/agb), insbesondere § 5 (Abrechnung nach Beleg).");
    expect(receiptTermsMessage("https://example.org///")).toContain("(https://example.org/agb)");
  });

  it("AGB consent names and links the ride's version (§ 15 Abs. 2, P7); the metadata keeps it", () => {
    const content = checkoutContent({ ...receiptInput(1), termsVersion: "receipt-2" });
    expect(content.custom_text!.terms_of_service_acceptance.message).toBe(
      "Ich akzeptiere die [AGB in der Fassung „receipt-2“](https://taxi-teilen.de/agb/receipt-2), insbesondere § 5 (Abrechnung nach Beleg).",
    );
    expect(content.extraMetadata).toEqual({ settlement_model: "receipt", terms_version: "receipt-2" });
    // A version without a page of its own (rides of receipt-1) links /agb without naming it
    expect(receiptTermsMessage(SITE, "receipt-1")).toBe(receiptTermsMessage(SITE));
    expect(receiptTermsMessageV2(SITE, 1380, "receipt-2")).toContain("(https://taxi-teilen.de/agb/receipt-2)");
  });

  it("v2: the versioned consent and metadata, amounts unchanged", () => {
    const terms = settlementTerms(15000, 4, 15, 20, { rulesVersion: 2 });
    const c = upfrontCharge(terms, 1);
    const content = checkoutContent({
      model: "receipt", routeName: ROUTE, persons: 1, amountCents: c.amount_cents, shareCents: c.share_cents,
      feeCents: c.fee_cents, bufferCents: c.buffer_cents, feePct: 15, freeCancellation: true, siteUrl: SITE,
      rulesVersion: 2, capFareCents: terms.rCapCents, maxFareCents: terms.rMaxCents!, maxTopupCents: 1380, termsVersion: "receipt-2",
    });
    expect(content.line_items.map((l) => l.price_data.unit_amount)).toEqual([c.share_cents, c.fee_cents, c.buffer_cents]);
    expect(content.line_items.reduce((s, l) => s + l.price_data.unit_amount, 0)).toBe(c.amount_cents);
    expect(content.extraMetadata).toMatchObject({ rules_version: "2", terms_version: "receipt-2" });
    expect(content.custom_text!.terms_of_service_acceptance.message).toContain("[AGB in der Fassung „receipt-2“]");
  });

  it("sums to the payment row for every booking size (payments_amount_parts)", () => {
    for (const rulesVersion of [1, 2] as const) {
      for (const persons of [1, 2, 3, 4, 5, 6, 7]) {
        const terms = settlementTerms(17000, 8, 15, rulesVersion === 1 ? 10 : 20, { rulesVersion });
        const c = upfrontCharge(terms, persons);
        const content = checkoutContent({
          model: "receipt", routeName: ROUTE, persons, amountCents: c.amount_cents, shareCents: c.share_cents,
          feeCents: c.fee_cents, bufferCents: c.buffer_cents, feePct: 15, freeCancellation: true, siteUrl: SITE,
        });
        const lines = content.line_items.map((l) => l.price_data.unit_amount);
        expect(lines[0], `${persons}`).toBe(c.share_cents);
        expect(lines[1], `${persons}`).toBe(c.fee_cents);
        expect(lines.reduce((s, x) => s + x, 0), `${persons}`).toBe(c.amount_cents);
      }
    }
  });

  it("a buffer of 0 gets no line and no buffer sentence", () => {
    const content = checkoutContent({ ...receiptInput(1), amountCents: 4313, bufferCents: 0 });
    expect(content.line_items).toHaveLength(2);
    expect(content.custom_text!.submit.message).not.toContain("Puffer");
    expect(receiptSubmitMessage(4313, 0, 4313)).not.toContain("Puffer");
  });

  it("refuses amounts that do not add up", () => {
    expect(() => checkoutContent({ ...receiptInput(1), amountCents: 4745 })).toThrow(/share \+ fee \+ buffer/);
    expect(() => checkoutContent({ ...receiptInput(1), bufferCents: -1 })).toThrow();
    expect(() => checkoutContent({ ...receiptInput(1), persons: 0 })).toThrow();
  });

  it("copy rules: no em dash, no 'bis zu', informal du, brand TaxiTeilen", () => {
    const content = checkoutContent(receiptInput(1, false));
    const texts = [
      ...content.line_items.flatMap((l) => [l.price_data.product_data.name, l.price_data.product_data.description]),
      content.custom_text!.submit.message,
      content.custom_text!.terms_of_service_acceptance.message,
    ];
    for (const text of texts) {
      expect(text).not.toMatch(/[—–]/);
      expect(text).not.toMatch(/bis zu \d/i);
      expect(text).not.toMatch(/\bSie\b|\bIhr(e|en|em)?\b/);
    }
    expect(texts).toContain("Servicegebühr TaxiTeilen, 15 %");
  });
});
