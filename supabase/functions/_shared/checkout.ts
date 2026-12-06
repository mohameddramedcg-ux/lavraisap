// Enregistre un paiement Stripe terminé : appelé par le webhook, et par le site au retour du paiement
// (au cas où l'avis de Stripe tarde ou n'arrive pas). Sans effet si le paiement est déjà enregistré.
import { activatePaidBoosts } from "./boosts.ts";
import { admin, check, emailOf } from "./db.ts";
import { esc, p, sendEmail } from "./email.ts";
import { siteUrl } from "./http.ts";
import { eur } from "./money.ts";
import { stripe, type Stripe } from "./stripe.ts";

export async function onCheckoutCompleted(session: Stripe.Checkout.Session) {
  if (session.payment_status !== "paid") return; // paiements différés : on attend async_payment_succeeded
  const kind = session.metadata?.kind;
  const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;

  if (kind === "boost") {
    const rows = check(await admin.from("boost_purchases").update({
      status: "paid", paid_at: new Date().toISOString(), stripe_payment_intent: paymentIntent,
    }).eq("id", session.metadata!.boost_id).eq("status", "awaiting_payment").select());
    const boost = rows?.[0];
    if (!boost) return;
    if (boost.listing_id) await activatePaidBoosts(boost.listing_id);
    return;
  }

  if (kind === "order") {
    const orderId = session.metadata!.order_id;
    let chargeId: string | null = null;
    if (paymentIntent) {
      const pi = await stripe.paymentIntents.retrieve(paymentIntent);
      chargeId = typeof pi.latest_charge === "string" ? pi.latest_charge : pi.latest_charge?.id ?? null;
    }
    // deno-lint-ignore no-explicit-any
    const s = session as any;
    const ship = s.collected_information?.shipping_details ?? s.shipping_details ?? null;
    const address = {
      name: ship?.name ?? session.customer_details?.name ?? "",
      phone: session.customer_details?.phone ?? "",
      line1: ship?.address?.line1 ?? "", line2: ship?.address?.line2 ?? "",
      postal_code: ship?.address?.postal_code ?? "", city: ship?.address?.city ?? "", country: ship?.address?.country ?? "",
    };
    const rows = check(await admin.from("orders").update({
      status: "paid", paid_at: new Date().toISOString(), stripe_payment_intent: paymentIntent,
      stripe_charge_id: chargeId, shipping_address: address,
    }).eq("id", orderId).eq("status", "awaiting_payment").select());
    const order = rows?.[0];
    if (!order) {
      console.error(`Paiement reçu pour une commande qui n'attend plus de paiement : ${orderId}. À vérifier dans Stripe.`);
      return;
    }
    if (order.listing_id) {
      check(await admin.from("listings").update({ status: "sold", reserved_until: null, boost_until: null, boost_type: "none" }).eq("id", order.listing_id));
    }
    const addr = [address.name, address.line1, address.line2, `${address.postal_code} ${address.city}`, address.country, address.phone]
      .filter((x) => x && x.trim()).map(esc).join("<br>");
    await sendEmail(await emailOf(order.buyer_id), "Merci pour votre achat",
      p(`Votre paiement de <b>${eur(order.total)}</b> pour <b>${esc(order.listing_title)}</b> est confirmé.`) +
      p("Le vendeur va expédier l'article. Votre argent reste protégé : il n'est versé au vendeur qu'après votre confirmation de réception.") +
      p(`Livraison à :<br>${addr}`),
      { url: `${siteUrl()}/#/achats`, label: "Suivre ma commande" });
    await sendEmail(await emailOf(order.seller_id), "Vous avez vendu un article !",
      p(`<b>${esc(order.listing_title)}</b> vient d'être payé. Expédiez-le rapidement à :`) +
      p(addr) +
      p(`Indiquez ensuite le numéro de suivi sur le site. Vous recevrez <b>${eur(order.seller_amount)}</b> dès que l'acheteur aura confirmé la réception.`),
      { url: `${siteUrl()}/#/ventes`, label: "Indiquer l'expédition" });
  }
}
