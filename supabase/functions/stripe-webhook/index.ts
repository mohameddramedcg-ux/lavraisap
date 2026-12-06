// Reçoit les événements de Stripe : paiements terminés ou expirés, comptes vendeurs mis à jour, litiges.
import { activatePaidBoosts } from "../_shared/boosts.ts";
import { admin, check, emailOf } from "../_shared/db.ts";
import { esc, p, sendEmail } from "../_shared/email.ts";
import { json, siteUrl } from "../_shared/http.ts";
import { eur } from "../_shared/money.ts";
import { cryptoProvider, stripe, type Stripe } from "../_shared/stripe.ts";

async function verify(req: Request, raw: string): Promise<Stripe.Event> {
  const sig = req.headers.get("stripe-signature") ?? "";
  // Deux points d'entrée possibles chez Stripe : la plateforme et les comptes connectés
  const secrets = [Deno.env.get("STRIPE_WEBHOOK_SECRET"), Deno.env.get("STRIPE_CONNECT_WEBHOOK_SECRET")].filter(Boolean) as string[];
  let lastError: unknown;
  for (const secret of secrets) {
    try {
      return await stripe.webhooks.constructEventAsync(raw, sig, secret, undefined, cryptoProvider);
    } catch (e) { lastError = e; }
  }
  throw lastError ?? new Error("Aucun secret de webhook configuré");
}

async function onCheckoutCompleted(session: Stripe.Checkout.Session) {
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

async function onCheckoutExpired(session: Stripe.Checkout.Session) {
  const kind = session.metadata?.kind;
  if (kind === "boost") {
    await admin.from("boost_purchases").update({ status: "cancelled" }).eq("id", session.metadata!.boost_id).eq("status", "awaiting_payment");
  }
  if (kind === "order") {
    const rows = check(await admin.from("orders").update({ status: "cancelled" })
      .eq("id", session.metadata!.order_id).eq("status", "awaiting_payment").select("listing_id"));
    const listingId = rows?.[0]?.listing_id;
    if (listingId) {
      // On ne libère l'article que si personne d'autre ne l'a réservé entre-temps
      await admin.from("listings").update({ status: "approved", reserved_until: null })
        .eq("id", listingId).eq("status", "reserved").lte("reserved_until", new Date(Date.now() + 60000).toISOString());
    }
  }
}

async function onAccountUpdated(account: Stripe.Account) {
  const enabled = !!account.payouts_enabled && account.capabilities?.transfers === "active";
  await admin.from("profiles").update({ payouts_enabled: enabled }).eq("stripe_account_id", account.id);
}

async function onDispute(dispute: Stripe.Dispute) {
  const pi = typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id;
  if (!pi) return;
  const rows = check(await admin.from("orders").update({ status: "disputed", dispute_reason: `Contestation bancaire (${dispute.reason})` })
    .eq("stripe_payment_intent", pi).in("status", ["paid", "shipped"]).select("listing_title"));
  if (rows?.length) {
    await sendEmail(Deno.env.get("ADMIN_EMAIL") ?? null, "Contestation bancaire",
      p(`L'acheteur de <b>${esc(rows[0].listing_title)}</b> a contesté le paiement auprès de sa banque. Répondez dans le tableau de bord Stripe.`));
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Méthode non autorisée" }, 405);
  const raw = await req.text();
  let event: Stripe.Event;
  try {
    event = await verify(req, raw);
  } catch (e) {
    console.error("Signature Stripe invalide :", e);
    return json({ error: "Signature invalide" }, 400);
  }
  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        await onCheckoutCompleted(event.data.object as Stripe.Checkout.Session); break;
      case "checkout.session.expired":
      case "checkout.session.async_payment_failed":
        await onCheckoutExpired(event.data.object as Stripe.Checkout.Session); break;
      case "account.updated":
        await onAccountUpdated(event.data.object as Stripe.Account); break;
      case "charge.dispute.created":
        await onDispute(event.data.object as Stripe.Dispute); break;
    }
  } catch (e) {
    console.error(`Erreur sur ${event.type} :`, e);
    return json({ error: "Erreur de traitement" }, 500); // Stripe réessaiera
  }
  return json({ received: true });
});
