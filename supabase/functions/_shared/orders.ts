import { admin, check, emailOf } from "./db.ts";
import { stripe } from "./stripe.ts";
import { HttpError, siteUrl } from "./http.ts";
import { toCents, eur } from "./money.ts";
import { sendEmail, p, esc } from "./email.ts";

// deno-lint-ignore no-explicit-any
export type Order = Record<string, any>;

export async function getOrder(id: string): Promise<Order> {
  const { data } = await admin.from("orders").select("*").eq("id", id).maybeSingle();
  if (!data) throw new HttpError(404, "Commande introuvable");
  return data;
}

/** Verse au vendeur sa part (prix + port - commission). Appelé à la réception ou par l'équipe. */
export async function releaseToSeller(order: Order, reason: string) {
  if (!["paid", "shipped", "disputed"].includes(order.status)) {
    throw new HttpError(409, "Cette commande ne peut pas être clôturée");
  }
  const { data: seller } = await admin.from("profiles").select("stripe_account_id").eq("id", order.seller_id).maybeSingle();
  if (!seller?.stripe_account_id) throw new HttpError(409, "Le vendeur n'a pas de compte de versement");

  const transfer = await stripe.transfers.create({
    amount: toCents(order.seller_amount),
    currency: "eur",
    destination: seller.stripe_account_id,
    transfer_group: order.id,
    ...(order.stripe_charge_id ? { source_transaction: order.stripe_charge_id } : {}),
    description: `LAVRAISAP — ${order.listing_title}`,
    metadata: { order_id: order.id },
  }, { idempotencyKey: `release-${order.id}` });

  check(await admin.from("orders").update({
    status: "completed", stripe_transfer_id: transfer.id, completed_at: new Date().toISOString(),
  }).eq("id", order.id));

  await sendEmail(await emailOf(order.seller_id), "Votre argent est en route",
    p(`La vente de <b>${esc(order.listing_title)}</b> est terminée (${esc(reason)}).`) +
    p(`<b>${eur(order.seller_amount)}</b> ont été versés sur votre compte de paiement. Ils arrivent sur votre compte bancaire sous quelques jours.`),
    { url: `${siteUrl()}/#/ventes`, label: "Voir mes ventes" });
}

/** Rembourse intégralement l'acheteur et remet l'article en vente. */
export async function refundBuyer(order: Order, reason: string) {
  if (!["paid", "shipped", "disputed"].includes(order.status)) {
    throw new HttpError(409, "Cette commande ne peut pas être remboursée");
  }
  if (order.stripe_payment_intent) {
    await stripe.refunds.create({ payment_intent: order.stripe_payment_intent }, { idempotencyKey: `order-refund-${order.id}` });
  }
  check(await admin.from("orders").update({ status: "refunded" }).eq("id", order.id));
  if (order.listing_id) {
    check(await admin.from("listings").update({ status: "approved", reserved_until: null })
      .eq("id", order.listing_id).eq("status", "sold"));
  }
  const body = p(`La commande de <b>${esc(order.listing_title)}</b> a été annulée et remboursée (${esc(reason)}).`);
  await sendEmail(await emailOf(order.buyer_id), "Commande remboursée",
    body + p(`Le montant de <b>${eur(order.total)}</b> sera recrédité sur votre carte sous 5 à 10 jours.`),
    { url: `${siteUrl()}/#/achats`, label: "Voir mes achats" });
  await sendEmail(await emailOf(order.seller_id), "Commande annulée", body + p("L'article est de nouveau en vente."),
    { url: `${siteUrl()}/#/ventes`, label: "Voir mes ventes" });
}
