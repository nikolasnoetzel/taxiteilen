// The user's Stripe customer (supabase/functions/_shared/customers.ts):
// one customer per user even when two first requests race, and account
// deletion leaves nothing at Stripe that identifies the person.
import { describe, expect, it, vi } from "vitest";
import {
  createStripeCustomer,
  customerExport,
  scrubCustomer,
  userCustomerIds,
} from "../../supabase/functions/_shared/customers";
import { FakeDb } from "./fakes";

type Args = Parameters<typeof createStripeCustomer>;
const USER = "6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10";

const pager = <T,>(items: T[]) => ({ autoPagingToArray: async () => [...items] });
const missing = () => Object.assign(new Error("No such customer: 'cus_gone'"), { code: "resource_missing" });

/** Just the customer API that customers.ts uses, with a call log. */
function fakeStripe() {
  let n = 0;
  const calls: Array<[string, ...unknown[]]> = [];
  const customers: Record<string, Record<string, unknown>> = {};
  const cards: Record<string, Array<{ id: string; type: string; card: Record<string, unknown> }>> = {};
  const taxIds: Record<string, Array<{ id: string; type: string; value: string }>> = {};
  const stripe = {
    customers: {
      create: vi.fn(async (params: Record<string, unknown>) => {
        const id = `cus_${++n}`;
        customers[id] = { id, ...params };
        calls.push(["create", id]);
        return customers[id];
      }),
      del: vi.fn(async (id: string) => {
        calls.push(["del", id]);
        delete customers[id];
        return { id, deleted: true };
      }),
      retrieve: vi.fn(async (id: string) => {
        if (!customers[id]) throw missing();
        return { ...customers[id], tax_ids: { data: taxIds[id] ?? [] } };
      }),
      update: vi.fn(async (id: string, params: Record<string, unknown>) => {
        if (!customers[id]) throw missing();
        calls.push(["update", id, params]);
        Object.assign(customers[id], params);
        return customers[id];
      }),
      search: vi.fn(({ query }: { query: string }) =>
        pager(Object.values(customers).filter((c) => query.includes(String((c.metadata as Record<string, string>)?.user_id)))),
      ),
      listPaymentMethods: vi.fn((id: string) => {
        if (!customers[id]) return { autoPagingToArray: async () => Promise.reject(missing()) };
        return pager(cards[id] ?? []);
      }),
      listTaxIds: vi.fn((id: string) => pager(taxIds[id] ?? [])),
      deleteTaxId: vi.fn(async (id: string, taxId: string) => {
        calls.push(["deleteTaxId", id, taxId]);
        taxIds[id] = (taxIds[id] ?? []).filter((t) => t.id !== taxId);
      }),
    },
    paymentMethods: {
      detach: vi.fn(async (pm: string) => {
        calls.push(["detach", pm]);
        for (const list of Object.values(cards)) {
          const i = list.findIndex((c) => c.id === pm);
          if (i >= 0) list.splice(i, 1);
        }
      }),
    },
  };
  return { stripe: stripe as unknown as Args[1], customers, cards, taxIds, calls };
}

function dbWithProfile(stripe_customer_id: string | null) {
  const db = new FakeDb();
  db.tables.profiles = [{ user_id: USER, stripe_customer_id }];
  return db;
}
const asAdmin = (db: FakeDb) => db as unknown as Args[0];

describe("createStripeCustomer", () => {
  it("stores the new customer when the profile has none", async () => {
    const db = dbWithProfile(null);
    const s = fakeStripe();
    const id = await createStripeCustomer(asAdmin(db), s.stripe, USER, "anna@example.com", "Anna Schmidt");
    expect(id).toBe("cus_1");
    expect(db.tables.profiles[0].stripe_customer_id).toBe("cus_1");
    expect(s.customers.cus_1).toMatchObject({ email: "anna@example.com", name: "Anna Schmidt", metadata: { user_id: USER } });
  });

  it("uses the customer another request stored first and deletes its own (checkout and portal at once)", async () => {
    const db = dbWithProfile(null);
    const s = fakeStripe();
    // Both requests read "no customer" before either one stored theirs
    const [a, b] = await Promise.all([
      createStripeCustomer(asAdmin(db), s.stripe, USER, "anna@example.com", "Anna"),
      createStripeCustomer(asAdmin(db), s.stripe, USER, "anna@example.com", "Anna"),
    ]);
    expect(a).toBe(b);
    expect(db.tables.profiles[0].stripe_customer_id).toBe(a);
    expect(Object.keys(s.customers)).toEqual([a]);
    expect(s.calls.filter((c) => c[0] === "del")).toHaveLength(1);
  });

  it("replaces a stale id only while the profile still holds it", async () => {
    const db = dbWithProfile("cus_stale");
    const s = fakeStripe();
    expect(await createStripeCustomer(asAdmin(db), s.stripe, USER, null, null, "cus_stale")).toBe("cus_1");
    expect(db.tables.profiles[0].stripe_customer_id).toBe("cus_1");

    // Someone replaced it in between: keep theirs, drop ours
    db.tables.profiles[0].stripe_customer_id = "cus_theirs";
    expect(await createStripeCustomer(asAdmin(db), s.stripe, USER, null, null, "cus_stale")).toBe("cus_theirs");
    expect(s.customers.cus_2).toBeUndefined();
  });

  it("does not hand out a customer it could not store", async () => {
    const db = dbWithProfile(null);
    const s = fakeStripe();
    db.failNext("profiles", "update");
    await expect(createStripeCustomer(asAdmin(db), s.stripe, USER, null, null)).rejects.toThrow(/not stored/);
    expect(Object.keys(s.customers)).toEqual([]);
  });
});

describe("account deletion at Stripe", () => {
  it("finds every customer of the user, also one that is not stored", async () => {
    const s = fakeStripe();
    s.customers.cus_a = { id: "cus_a", metadata: { user_id: USER } };
    s.customers.cus_b = { id: "cus_b", metadata: { user_id: USER } };
    s.customers.cus_x = { id: "cus_x", metadata: { user_id: "someone-else" } };
    expect((await userCustomerIds(s.stripe, USER, "cus_a")).sort()).toEqual(["cus_a", "cus_b"]);
    await expect(userCustomerIds(s.stripe, "x' OR metadata['user_id']:'*", null)).rejects.toThrow();
  });

  it("detaches the cards, deletes the VAT ids and clears everything that identifies the person", async () => {
    const s = fakeStripe();
    s.customers.cus_a = {
      id: "cus_a",
      email: "anna@example.com",
      name: "Schmidt GmbH",
      phone: "+491711234567",
      address: { line1: "Hauptstr. 1", city: "Kiel" },
      metadata: { user_id: USER },
    };
    s.cards.cus_a = [
      { id: "pm_1", type: "card", card: { brand: "visa", last4: "4242" } },
      { id: "pm_2", type: "card", card: { brand: "mastercard", last4: "4444" } },
    ];
    s.taxIds.cus_a = [{ id: "txi_1", type: "eu_vat", value: "DE123456789" }];

    expect(await scrubCustomer(s.stripe, "cus_a")).toBe("scrubbed");
    expect(s.cards.cus_a).toEqual([]);
    expect(s.taxIds.cus_a).toEqual([]);
    expect(s.customers.cus_a).toMatchObject({
      email: "",
      name: "",
      phone: "",
      address: "",
      shipping: "",
      description: "",
      metadata: { user_id: "", account_deleted: "true" },
    });
  });

  it("treats a customer Stripe does not know as done", async () => {
    const s = fakeStripe();
    expect(await scrubCustomer(s.stripe, "cus_gone")).toBe("missing");
  });
});

describe("data export of the Stripe customer", () => {
  it("contains billing details, VAT ids and the saved cards without card numbers", async () => {
    const s = fakeStripe();
    s.customers.cus_a = { id: "cus_a", email: "anna@example.com", name: "Schmidt GmbH", phone: null, address: { city: "Kiel" } };
    s.cards.cus_a = [{ id: "pm_1", type: "card", card: { brand: "visa", last4: "4242", exp_month: 4, exp_year: 2029, fingerprint: "fp" } }];
    s.taxIds.cus_a = [{ id: "txi_1", type: "eu_vat", value: "DE123456789" }];
    const out = await customerExport(s.stripe, "cus_a");
    expect(out).toEqual({
      customer_id: "cus_a",
      name: "Schmidt GmbH",
      email: "anna@example.com",
      phone: null,
      address: { city: "Kiel" },
      tax_ids: [{ type: "eu_vat", value: "DE123456789" }],
      saved_cards: [{ brand: "visa", last4: "4242", exp_month: 4, exp_year: 2029 }],
    });
    expect(JSON.stringify(out)).not.toContain("pm_1");
    expect(await customerExport(s.stripe, "cus_gone")).toBeNull();
  });
});
