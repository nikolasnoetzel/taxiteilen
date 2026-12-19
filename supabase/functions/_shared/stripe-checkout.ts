// Stripe Checkout content of a booking (join-ride): line items, the text above
// the pay button, the AGB consent and the session metadata. Pure module (no
// Deno/Node APIs), unit-tested from src/test/settlement-money*.test.ts.
//
// Two models (ride_groups.settlement_model, frozen at create-ride):
// - fixed:   exactly today's single line item (share + fee). Nothing else is
//            added, so fixed-price checkouts look and behave as before.
// - receipt: spec C.1. Line items for the share at the Richtpreis, the
//            service fee and the buffer, each on its own line (AGB § 7 Abs. 7:
//            the share is owed to the initiator, the fee is TaxiTeilen's),
//            custom_text.submit with the amount charged today as the main
//            figure (PAngV, owner decision N.1), AGB consent with a link to
//            the ride's AGB version (§ 15 Abs. 2) and § 5, German locale.
//            Only reachable for rides created while
//            settlement_config.receipt_model_enabled was on.
//            Rules version 2 (democratic settlement, D2.C1): the payment
//            method is saved for this ride (setup_future_usage off_session)
//            with the consent to a top-up up to a stated maximum.
import { fareShareLineName, formatEuro, serviceFeeLineName } from "./pricing.ts";
import { termsLabel, termsUrl } from "./terms-pages.ts";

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
  /** receipt rides: frozen rules version (absent = 1, the cap model) */
  rulesVersion?: 1 | 2;
  /** v2: R_cap of the ride, the Puffergrenze (above it everybody shares the excess) */
  capFareCents?: number;
  /** v2: R_max of the ride, the Höchstgrenze (never more is shared out, AGB § 5 Abs. 3 c) */
  maxFareCents?: number;
  /** v2: the most this booking can be charged as a top-up (maxTopup) */
  maxTopupCents?: number;
  /** v2: settlement_config.offsession_consent_version */
  consentVersion?: string;
  /** receipt rides: ride_groups.terms_version, the AGB version of the ride (§ 15 Abs. 2) */
  termsVersion?: string | null;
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
  /**
   * v2: merged into payment_intent_data (setup_future_usage off_session on the
   * existing customer). join-ride must then NOT send saved_payment_method_options
   * (the "save" checkbox conflicts with it).
   */
  paymentIntentDataExtra?: { setup_future_usage: "off_session" };
}

export { fareShareLineName, serviceFeeLineName };

export const SERVICE_FEE_LINE_DESCRIPTION =
  "Entgelt von TaxiTeilen für die Organisation der Fahrt, die Prüfung des Belegs und die Abrechnung.";

/** Today's (fixed-price) cancellation note, unchanged. */
function fixedCancelNote(free: boolean): string {
  return free
    ? "Kostenlose Stornierung bis 24h vor Abfahrt."
    : "Weniger als 24h bis zur Abfahrt: bei Stornierung wird der Betrag einbehalten.";
}

/**
 * P1/P2 for receipt rides: a late cancellation is settled like a seat that
 * rode along (AGB § 8 Abs. 1), with a possible top-up under rules version 2.
 */
function receiptCancelNote(free: boolean, topup: boolean): string {
  if (free) return "Kostenlose Stornierung bis 24 Stunden vor Abfahrt.";
  return "Weniger als 24 Stunden bis zur Abfahrt: Stornierst du, rechnen wir deinen Platz trotzdem nach dem Taxibeleg ab" +
    (topup ? "; eine Nachzahlung ist möglich." : ".");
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

/**
 * AGB consent in Checkout. With the ride's AGB version (§ 15 Abs. 2: named
 * and linked in the payment window) the link goes to /agb/<version>; rides
 * without a version page link /agb.
 */
export function receiptTermsMessage(siteUrl: string, termsVersion?: string | null): string {
  return `Ich akzeptiere die [${termsLabel(termsVersion)}](${termsUrl(siteUrl, termsVersion)}), insbesondere § 5 (Abrechnung nach Beleg).`;
}

/**
 * D2.C1 submit message (v2): today's amount first, the top-up rule with the
 * Puffergrenze, the Höchstgrenze and the Höchstbetrag der Nachzahlung (AGB
 * § 5 Abs. 3 and 8), the expected amount.
 */
export function receiptSubmitMessageV2(
  amountCents: number,
  bufferCents: number,
  indicativeCents: number,
  capFareCents: number,
  maxTopupCents: number,
  maxFareCents: number,
): string {
  const parts = [`Heute zahlst du ${formatEuro(amountCents)}.`];
  if (bufferCents > 0) parts.push(`Darin sind ${formatEuro(bufferCents)} Puffer.`);
  parts.push("Nach der Fahrt rechnen wir mit dem Taxibeleg ab und erstatten automatisch, was du nicht brauchst.");
  if (maxTopupCents > 0) {
    parts.push(
      `Kostet das Taxi mehr als ${formatEuro(capFareCents)}, teilen sich alle Plätze den Mehrbetrag zu gleichen Teilen, ` +
        `auch die des Initiators, bis zu einem Fahrpreis von ${formatEuro(maxFareCents)}.`,
    );
    parts.push(`Deinen Teil buchen wir dann nach, höchstens ${formatEuro(maxTopupCents)}.`);
  }
  parts.push(`Kostet das Taxi den Richtpreis, zahlst du am Ende ${formatEuro(indicativeCents)}.`);
  return parts.join(" ");
}

/** D2.C1 consent (v2): AGB § 5 plus saving the payment method and the top-up up to the maximum, announced by mail. */
export function receiptTermsMessageV2(siteUrl: string, maxTopupCents: number, termsVersion?: string | null): string {
  return `${receiptTermsMessage(siteUrl, termsVersion)} Ich bin einverstanden, dass TaxiTeilen meine Zahlungsart für diese Fahrt speichert ` +
    `und Mehrkosten laut geprüftem Taxibeleg bis höchstens ${formatEuro(maxTopupCents)} nachbucht. ` +
    "Vorher bekomme ich eine E-Mail mit Betrag und Datum.";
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
  // AGB § 7 Abs. 7: the share (owed to the initiator) and the service fee
  // (TaxiTeilen's) on lines of their own. Same amounts as before, so the
  // session total stays share + fee + buffer = payments.amount_cents.
  const line_items: CheckoutLineItem[] = [
    {
      price_data: {
        currency: "eur",
        product_data: {
          name: fareShareLineName(persons),
          description:
            `${input.routeName}. Dein Anteil an den Taxikosten am Richtpreis, den du dem Initiator der Fahrt schuldest. ` +
            receiptCancelNote(input.freeCancellation, input.rulesVersion === 2 && (input.maxTopupCents ?? 0) > 0),
        },
        unit_amount: input.shareCents,
      },
      quantity: 1,
    },
  ];
  // A fee or buffer of 0 gets no line of its own (Stripe shows no 0,00 lines).
  if (input.feeCents > 0) {
    line_items.push({
      price_data: {
        currency: "eur",
        product_data: { name: serviceFeeLineName(input.feePct), description: SERVICE_FEE_LINE_DESCRIPTION },
        unit_amount: input.feeCents,
      },
      quantity: 1,
    });
  }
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
  // The AGB version the rider accepts in this window (proof, § 15 Abs. 2).
  const termsMetadata: Record<string, string> = input.termsVersion ? { terms_version: input.termsVersion } : {};
  if (input.rulesVersion === 2) {
    const maxTopup = input.maxTopupCents;
    const cap = input.capFareCents;
    const maxFare = input.maxFareCents;
    if (maxTopup == null || !Number.isSafeInteger(maxTopup) || maxTopup < 0) throw new Error("checkout: maxTopupCents required for v2");
    if (cap == null || !Number.isSafeInteger(cap) || cap <= 0) throw new Error("checkout: capFareCents required for v2");
    if (maxFare == null || !Number.isSafeInteger(maxFare) || maxFare < cap) throw new Error("checkout: maxFareCents required for v2");
    return {
      line_items,
      custom_text: {
        submit: { message: receiptSubmitMessageV2(input.amountCents, input.bufferCents, indicative, cap, maxTopup, maxFare) },
        terms_of_service_acceptance: { message: receiptTermsMessageV2(input.siteUrl, maxTopup, input.termsVersion) },
      },
      consent_collection: { terms_of_service: "required" },
      locale: "de",
      extraMetadata: {
        settlement_model: "receipt",
        rules_version: "2",
        consent_version: input.consentVersion ?? "topup-1",
        max_topup_cents: String(maxTopup),
        ...termsMetadata,
      },
      paymentIntentDataExtra: { setup_future_usage: "off_session" },
    };
  }
  return {
    line_items,
    custom_text: {
      submit: { message: receiptSubmitMessage(input.amountCents, input.bufferCents, indicative) },
      terms_of_service_acceptance: { message: receiptTermsMessage(input.siteUrl, input.termsVersion) },
    },
    consent_collection: { terms_of_service: "required" },
    locale: "de",
    extraMetadata: { settlement_model: "receipt", ...termsMetadata },
  };
}
