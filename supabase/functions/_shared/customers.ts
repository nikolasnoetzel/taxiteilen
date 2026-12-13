// The user's Stripe customer (one per user, reused for every Checkout and the
// Customer Portal): creating it without duplicates, removing what identifies
// the person when the account is deleted, and reading it for the data export.
// Only `import type` from stripe.ts (whose esm.sh import does not load under
// Vitest), so the tests run this against a fake Stripe client.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import type { Stripe } from "./stripe.ts";

/**
 * Stripe's "No such customer" (e.g. a sandbox cus_ id after the switch to live
 * keys): param "customer" when the id was passed along (Checkout, portal),
 * the message when it is part of the path (retrieve, payment methods).
 */
export function isMissingCustomerError(err: unknown): boolean {
  const e = err as { code?: string; param?: string; message?: string } | null | undefined;
  return e?.code === "resource_missing" && (e.param === "customer" || /no such customer/i.test(e.message ?? ""));
}

/**
 * Create the user's Stripe customer and store its id in profiles. Callers use
 * it when profiles.stripe_customer_id is empty (`replacing` null) or when
 * Stripe no longer knows the stored id (`replacing` = that id).
 * `opts.preferredLocales` only for receipt rides (join-ride); every other
 * caller creates exactly the customer it always did.
 *
 * The id is stored only if the profile still holds what the caller saw (null
 * or the stale id). When another request stored its customer first (two
 * first payments, or a payment and the portal at the same moment), that one
 * is used and the customer created here is deleted again, so a saved card can
 * never end up on a customer the portal and the account deletion do not know.
 */
export async function createStripeCustomer(
  admin: SupabaseClient,
  stripe: Stripe,
  userId: string,
  email: string | null | undefined,
  name: string | null | undefined,
  replacing: string | null = null,
  opts: { preferredLocales?: string[] } = {},
): Promise<string> {
  const customer = await stripe.customers.create({
    email: email ?? undefined,
    name: name ?? undefined,
    metadata: { user_id: userId },
    // Receipt rides (settlement): Stripe's own mails to the customer in German
    ...(opts.preferredLocales?.length ? { preferred_locales: opts.preferredLocales } : {}),
  });
  const write = admin.from("profiles").update({ stripe_customer_id: customer.id }).eq("user_id", userId);
  const { data: stored, error } = await (replacing
    ? write.eq("stripe_customer_id", replacing)
    : write.is("stripe_customer_id", null)
  ).select("stripe_customer_id").maybeSingle();
  if (!error && stored) return customer.id;

  // Not stored: another request was first, or the write failed
  const { data: current, error: readError } = await admin
    .from("profiles")
    .select("stripe_customer_id")
    .eq("user_id", userId)
    .maybeSingle();
  const winner = (current?.stripe_customer_id as string | null | undefined) ?? null;
  await discardCustomer(stripe, customer.id);
  if (!error && !readError && winner && winner !== replacing) return winner;
  throw new Error(`Stripe customer not stored: ${error?.message ?? readError?.message ?? "profile changed"}`);
}

async function discardCustomer(stripe: Stripe, customerId: string): Promise<void> {
  try {
    await stripe.customers.del(customerId);
  } catch (err) {
    console.error("surplus Stripe customer not deleted", { customerId, error: (err as Error).message });
  }
}

const USER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Every Stripe customer of the user: the stored one plus any other created
 * for them (metadata.user_id), e.g. one whose surplus deletion failed.
 */
export async function userCustomerIds(stripe: Stripe, userId: string, storedId: string | null): Promise<string[]> {
  if (!USER_ID_RE.test(userId)) throw new Error("unexpected user id");
  const ids = new Set<string>(storedId ? [storedId] : []);
  const found = await stripe.customers
    .search({ query: `metadata['user_id']:'${userId}'`, limit: 100 })
    .autoPagingToArray({ limit: 1000 });
  for (const c of found) ids.add(c.id);
  return [...ids];
}

/**
 * Account deletion: detach every saved payment method, delete the VAT IDs and
 * clear name, e-mail, phone, description, billing and shipping address and
 * the link to the user. The customer object itself stays, so the payments
 * booked on it stay traceable for bookkeeping. "missing": Stripe does not
 * know the id (nothing stored there with the current key). Other errors
 * propagate.
 */
export async function scrubCustomer(stripe: Stripe, customerId: string): Promise<"scrubbed" | "missing"> {
  try {
    // Collect first: detaching while paging would shift the list under the cursor
    const methods = await stripe.customers
      .listPaymentMethods(customerId, { limit: 100 })
      .autoPagingToArray({ limit: 1000 });
    for (const pm of methods) await stripe.paymentMethods.detach(pm.id);
    const taxIds = await stripe.customers.listTaxIds(customerId, { limit: 100 }).autoPagingToArray({ limit: 1000 });
    for (const taxId of taxIds) await stripe.customers.deleteTaxId(customerId, taxId.id);
    await stripe.customers.update(customerId, {
      name: "",
      email: "",
      phone: "",
      description: "",
      address: "",
      shipping: "",
      metadata: { user_id: "", account_deleted: "true" },
    });
    return "scrubbed";
  } catch (err) {
    if (isMissingCustomerError(err)) return "missing";
    throw err;
  }
}

export interface CustomerExport {
  customer_id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  address: Stripe.Address | null;
  tax_ids: Array<{ type: string; value: string }>;
  /** Saved payment methods: brand, last 4 digits and expiry only. */
  saved_cards: Array<{ brand: string | null; last4: string | null; exp_month: number | null; exp_year: number | null }>;
}

/** What TaxiTeilen's Stripe customer holds about the user (data export, Art. 15 DSGVO); null when Stripe has none. */
export async function customerExport(stripe: Stripe, customerId: string): Promise<CustomerExport | null> {
  try {
    const customer = await stripe.customers.retrieve(customerId, { expand: ["tax_ids"] });
    if ((customer as Stripe.DeletedCustomer).deleted) return null;
    const c = customer as Stripe.Customer;
    const methods = await stripe.customers
      .listPaymentMethods(customerId, { limit: 100 })
      .autoPagingToArray({ limit: 1000 });
    return {
      customer_id: c.id,
      name: c.name ?? null,
      email: c.email ?? null,
      phone: c.phone ?? null,
      address: c.address ?? null,
      tax_ids: (c.tax_ids?.data ?? []).map((t) => ({ type: t.type, value: t.value })),
      saved_cards: methods.map((pm) => ({
        brand: pm.card?.brand ?? pm.type ?? null,
        last4: pm.card?.last4 ?? null,
        exp_month: pm.card?.exp_month ?? null,
        exp_year: pm.card?.exp_year ?? null,
      })),
    };
  } catch (err) {
    if (isMissingCustomerError(err)) return null;
    throw err;
  }
}
