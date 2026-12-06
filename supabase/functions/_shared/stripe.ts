import Stripe from "npm:stripe@23";
import { env } from "./http.ts";

// STRIPE_API_HOST ne sert qu'aux tests automatiques (faux serveur Stripe local).
// En production, ne la définissez pas.
const testHost = Deno.env.get("STRIPE_API_HOST");

export const stripe = new Stripe(env("STRIPE_SECRET_KEY"), {
  httpClient: Stripe.createFetchHttpClient(),
  ...(testHost ? { host: testHost, port: Number(Deno.env.get("STRIPE_API_PORT") ?? 443), protocol: "http" as const } : {}),
});
export const cryptoProvider = Stripe.createSubtleCryptoProvider();
export type { Stripe };
