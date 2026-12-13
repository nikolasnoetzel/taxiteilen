// Types for the Supabase Edge Function code that the tests import from
// supabase/functions/_shared. That code runs on Deno: it reads `Deno.env` and
// imports packages by "npm:" and "https://esm.sh/" specifiers, which the app's
// type check (tsc -p tsconfig.app.json) cannot resolve. These declarations let
// it check the shared code the tests use instead of failing on the imports.
// The edge functions themselves are type-checked by Deno on deploy.
/* eslint-disable @typescript-eslint/no-explicit-any */

declare const Deno: {
  env: { get(key: string): string | undefined };
};

declare module "npm:@supabase/supabase-js@2.57.2" {
  export * from "@supabase/supabase-js";
}

// Stripe is not an npm dependency of the app, so this is a loose stand-in for
// the parts of its API the shared code names (types stay `any` beyond that).
declare module "https://esm.sh/stripe@18.5.0" {
  class Stripe {
    constructor(key: string, config?: Record<string, unknown>);
    static createFetchHttpClient(): unknown;
    static createSubtleCryptoProvider(): unknown;
    [resource: string]: any;
  }
  namespace Stripe {
    type Account = Record<string, any>;
    type Transfer = Record<string, any>;
    type TransferListParams = Record<string, any>;
    type RefundListParams = Record<string, any>;
    type ApiList<T> = { data: T[]; has_more: boolean; [key: string]: any };
    type Address = Record<string, any>;
    type Customer = Record<string, any>;
    type DeletedCustomer = Record<string, any>;
    type PaymentMethod = Record<string, any>;
    type PaymentIntent = Record<string, any>;
    type Charge = Record<string, any>;
    // Settlement code picks fields of a refund (Pick<Refund, "id" | ...>), so
    // the ones it names are declared; everything else stays loose.
    type Refund = {
      id: string;
      status: string | null;
      amount: number;
      failure_reason?: string | null;
      [key: string]: any;
    };
    type Dispute = Record<string, any>;
    type Balance = Record<string, any>;
    type Event = Record<string, any>;
    type StripeError = Record<string, any>;
    namespace Checkout {
      type Session = Record<string, any>;
      type SessionCreateParams = Record<string, any>;
    }
    namespace BillingPortal {
      type Session = Record<string, any>;
      type SessionCreateParams = Record<string, any>;
    }
  }
  export default Stripe;
}
