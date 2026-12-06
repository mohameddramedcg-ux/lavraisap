import { admin, check } from "./db.ts";
import { stripe } from "./stripe.ts";

/** Active les mises en avant payées d'une annonce validée (section 3). */
export async function activatePaidBoosts(listingId: string) {
  const boosts = check(await admin.from("boost_purchases").select("*")
    .eq("listing_id", listingId).eq("status", "paid").order("paid_at"));
  if (!boosts?.length) return;
  const listing = check(await admin.from("listings").select("boost_type, boost_until, status").eq("id", listingId).single());
  if (listing.status !== "approved") return;

  const now = Date.now();
  let until = listing.boost_until && Date.parse(listing.boost_until) > now ? Date.parse(listing.boost_until) : now;
  let type = until > now ? listing.boost_type : "none";
  for (const b of boosts) {
    until += b.days * 86400000;
    if (b.boost_type === "home" || type === "none") type = b.boost_type;
  }
  check(await admin.from("listings").update({ boost_type: type, boost_until: new Date(until).toISOString() }).eq("id", listingId));
  check(await admin.from("boost_purchases").update({ status: "active", activated_at: new Date().toISOString() })
    .in("id", boosts.map((b) => b.id)));
}

/** Rembourse les mises en avant payées mais jamais activées (annonce refusée ou supprimée). */
export async function refundPaidBoosts(listingId: string): Promise<number> {
  const boosts = check(await admin.from("boost_purchases").select("*").eq("listing_id", listingId).eq("status", "paid"));
  let total = 0;
  for (const b of boosts ?? []) {
    if (b.stripe_payment_intent) {
      await stripe.refunds.create({ payment_intent: b.stripe_payment_intent }, { idempotencyKey: `boost-refund-${b.id}` });
    }
    check(await admin.from("boost_purchases").update({ status: "refunded" }).eq("id", b.id));
    total += Number(b.amount);
  }
  return total;
}
