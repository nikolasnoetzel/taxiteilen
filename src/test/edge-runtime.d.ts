// Tests import server helpers without executing their Deno entry points.
declare namespace Deno {
  const env: { get(name: string): string | undefined };
}

declare module "https://esm.sh/stripe@18.5.0" {
  import Stripe from "stripe";
  export default Stripe;
}