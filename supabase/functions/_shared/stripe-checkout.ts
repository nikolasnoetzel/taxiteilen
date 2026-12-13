// Stripe Checkout content of a booking (join-ride): line items, the text above
// the pay button, the AGB consent and the session metadata. Pure module (no
// Deno/Node APIs), unit-tested from src/test/settlement-money*.test.ts.
//
// Two models (ride_groups.settlement_model, frozen at create-ride):
// - fixed:   exactly today's single line item (share + fee). Nothing else is
//            added, so fixed-price checkouts look and behave as before.
// - receipt: spec C.1. Two line items (share + fee at the Richtpreis, and the
//            10 % buffer), custom_text.submit with the amount charged today as
//            the main figure (PAngV, owner decision N.1), AGB consent with a
//            link to § 5, German locale. Only reachable for rides created
//            while settlement_config.receipt_model_enabled was on.
import { formatEuro } from "./pricing.ts";

export type SettlementModel = "fixed" | "receipt";

export interface CheckoutContentInput {
  model: SettlementModel;
  routeName: string;
  persons: number;
  /** payments.amount_cents: what the rider is charged today */
  amountCents: number;
  /** payments.share_cents: share at the Richtpreis (fixed: the fixed share) */
  shareCents: number;
  /** payments.fee_cents */
  feeCents: number;
  /** payments.buffer_cents (0 for fixed rides) */
  bufferCents: number;
  /** ride_groups.fee_pct (receipt rides; fixed rides always say 15%) */
  feePct: number;
  /** policy.ts isFreeCancellation(departure_at) */
  freeCancellation: boolean;
  /** Public site origin for the AGB link (config SITE_URL, no trailing slash). */
  siteUrl: string;
}

export interface CheckoutLineItem {
  price_data: {
    currency: "eur";
    product_data: { name: string; description: string };
    unit_amount: number;
  };
  quantity: 1;
}

export interface CheckoutContent {
  line_items: CheckoutLineItem[];
  /** Receipt rides only. */
  custom_text?: {
    submit: { message: string };
    terms_of_service_acceptance: { message: string };
  };
  /** Receipt rides only. Requires a terms URL in the Stripe dashboard (K.1 step 3). */
  consent_collection?: { terms_of_service: "required" };
  /** Receipt rides only. */
  locale?: "de";
  /** Added to the session and PaymentIntent metadata (receipt rides only). */
  extraMetadata: Record<string, string>;
}

function personsLabel(persons: number): string {
  return persons === 1 ? "1 Person" : `${persons} Personen`;
}

/** Today's (fixed-price) cancellation note, unchanged. */
function fixedCancelNote(free: boolean): string {
  return free
    ? "Kostenlose Stornierung bis 24h vor Abfahrt."
    : "Weniger als 24h bis zur Abfahrt: bei Stornierung wird der Betrag einbehalten.";
}

/** P1/P2 for receipt rides: a late cancellation is settled like a seat that rode along. */
function receiptCancelNote(free: boolean): string {
  return free
    ? "Kostenlose Stornierung bis 24 Stunden vor Abfahrt."
    : "Weniger als 24 Stunden bis zur Abfahrt: Stornierst du, rechnen wir deinen Platz trotzdem nach dem Taxibeleg ab.";
}

export const BUFFER_LINE_NAME = "Puffer, kommt nach der Fahrt zurück, soweit nicht gebraucht";
export const BUFFER_LINE_DESCRIPTION =
  "Abgerechnet wird nach dem echten Taxibeleg. Was vom Puffer nicht gebraucht wird, erstatten wir automatisch.";

/**
 * C.1 submit message, shown above the pay button (also on phones, where
 * Checkout collapses the line items): the amount charged today first.
 */
export function receiptSubmitMessage(amountCents: number, bufferCents: number, indicativeCents: number): string {
  const parts = [`Heute zahlst du ${formatEuro(amountCents)}.`];
  if (bufferCents > 0) parts.push(`Darin sind ${formatEuro(bufferCents)} Puffer.`);
  parts.push("Nach der Fahrt rechnen wir mit dem Taxibeleg ab und erstatten automatisch, was du nicht brauchst.");
  parts.push(`Kostet das Taxi den Richtpreis, zahlst du am Ende ${formatEuro(indicativeCents)}.`);
  return parts.join(" ");
}

export function receiptTermsMessage(siteUrl: string): string {
  return `Ich akzeptiere die [AGB](${siteUrl.replace(/\/+$/, "")}/agb), insbesondere § 5 (Abrechnung nach Beleg).`;
}

/**
 * Line items and texts for one Checkout session. Throws on amounts that do not
 * add up (payments_amount_parts: amount = share + fee + buffer): a session
 * must never charge something else than the payment row says.
 */
export function checkoutContent(input: CheckoutContentInput): CheckoutContent {
  const { model, persons } = input;
  for (const [name, value] of Object.entries({
    amountCents: input.amountCents,
    shareCents: input.shareCents,
    feeCents: input.feeCents,
    bufferCents: input.bufferCents,
  })) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`checkout: ${name} must be an integer >= 0`);
  }
  if (!Number.isInteger(persons) || persons < 1) throw new Error("checkout: persons must be >= 1");

  if (model === "fixed") {
    // The line item join-ride built before the receipt model; only the
    // product name reads "TaxiTeilen: <route>" now (no em dash, copy rule).
    return {
      line_items: [
        {
          price_data: {
            currency: "eur",
            product_data: {
              name: `TaxiTeilen: ${input.routeName}`,
              description: `Fester Anteil für ${persons} Person${persons > 1 ? "en" : ""} inkl. 15% Servicegebühr. ${fixedCancelNote(input.freeCancellation)}`,
            },
            unit_amount: input.amountCents,
          },
          quantity: 1,
        },
      ],
      extraMetadata: {},
    };
  }

  const indicative = input.shareCents + input.feeCents;
  if (indicative + input.bufferCents !== input.amountCents) {
    throw new Error("checkout: amount_cents must equal share + fee + buffer");
  }
  const line_items: CheckoutLineItem[] = [
    {
      price_data: {
        currency: "eur",
        product_data: {
          name: `TaxiTeilen: ${input.routeName}`,
          description:
            `Fahrtanteil am Richtpreis für ${personsLabel(persons)} und ${input.feePct} % Servicegebühr. ` +
            receiptCancelNote(input.freeCancellation),
        },
        unit_amount: indicative,
      },
      quantity: 1,
    },
  ];
  // A buffer of 0 (only possible for tiny Richtpreise through rounding) gets
  // no line of its own.
  if (input.bufferCents > 0) {
    line_items.push({
      price_data: {
        currency: "eur",
        product_data: { name: BUFFER_LINE_NAME, description: BUFFER_LINE_DESCRIPTION },
        unit_amount: input.bufferCents,
      },
      quantity: 1,
    });
  }
  return {
    line_items,
    custom_text: {
      submit: { message: receiptSubmitMessage(input.amountCents, input.bufferCents, indicative) },
      terms_of_service_acceptance: { message: receiptTermsMessage(input.siteUrl) },
    },
    consent_collection: { terms_of_service: "required" },
    locale: "de",
    extraMetadata: { settlement_model: "receipt" },
  };
}
