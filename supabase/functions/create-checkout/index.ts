// Crée une page de paiement Stripe : mise en avant d'une annonce, ou achat d'un article.
import { admin, check, requireUser, settings } from "../_shared/db.ts";
import { handler, HttpError, siteUrl } from "../_shared/http.ts";
import { stripe } from "../_shared/stripe.ts";
import { onCheckoutCompleted } from "../_shared/checkout.ts";
import { commissionCents, toCents, toEuros } from "../_shared/money.ts";
import { BOOST_LABELS, RESERVATION_MINUTES, SHIPPING_COUNTRIES } from "../_shared/rules.ts";

Deno.serve(handler(async (req, body) => {
  const user = await requireUser(req);

  // ---------- Retour du paiement : vérification directe auprès de Stripe ----------
  if (body.type === "sync") {
    let sessionId = String(body.session_id ?? "");
    if (body.order_id) {
      // Commande restée « en attente de paiement » : l'acheteur ou le vendeur peut demander une vérification.
      const { data: order } = await admin.from("orders").select("buyer_id, seller_id, stripe_session_id, status")
        .eq("id", String(body.order_id)).maybeSingle();
      if (!order || (order.buyer_id !== user.id && order.seller_id !== user.id)) throw new HttpError(404, "Commande introuvable");
      if (order.status !== "awaiting_payment" || !order.stripe_session_id) return { paid: order.status !== "awaiting_payment" };
      sessionId = order.stripe_session_id;
    }
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) throw new HttpError(400, "Paiement inconnu");
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const meta = session.metadata ?? {};
    if (!body.order_id) {
      const owner = meta.kind === "order"
        ? (await admin.from("orders").select("buyer_id").eq("id", meta.order_id).maybeSingle()).data?.buyer_id
        : meta.kind === "boost"
        ? (await admin.from("boost_purchases").select("user_id").eq("id", meta.boost_id).maybeSingle()).data?.user_id
        : null;
      if (owner !== user.id) throw new HttpError(403, "Ce paiement ne vous appartient pas");
    }
    await onCheckoutCompleted(session);
    return { paid: session.payment_status === "paid" };
  }

  const s = await settings();
  const listingId = String(body.listing_id ?? "");
  const { data: listing } = await admin.from("listings").select("*").eq("id", listingId).maybeSingle();
  if (!listing) throw new HttpError(404, "Annonce introuvable");
  const expiresAt = Math.floor(Date.now() / 1000) + RESERVATION_MINUTES * 60;

  // ---------- Mise en avant (section 3) ----------
  if (body.type === "boost") {
    const boostType = body.boost_type;
    if (!(boostType in BOOST_LABELS)) throw new HttpError(400, "Offre inconnue");
    if (listing.seller_id !== user.id) throw new HttpError(403, "Ce n'est pas votre annonce");
    if (!["pending", "approved", "changes"].includes(listing.status)) {
      throw new HttpError(409, "Cette annonce ne peut pas être mise en avant");
    }
    const amount = boostType === "home" ? s.boost_home_price : s.boost_search_price;
    const boost = check(await admin.from("boost_purchases").insert({
      listing_id: listing.id, user_id: user.id, boost_type: boostType, days: s.boost_days, amount,
    }).select().single());

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: user.email,
      locale: "fr",
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "eur",
          unit_amount: toCents(amount),
          product_data: { name: `${BOOST_LABELS[boostType]} — ${s.boost_days} jours`, description: listing.title },
        },
      }],
      metadata: { kind: "boost", boost_id: boost.id },
      payment_intent_data: { metadata: { kind: "boost", boost_id: boost.id } },
      success_url: `${siteUrl()}/#/paiement/ok?type=boost&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${siteUrl()}/#/mes-annonces`,
      expires_at: expiresAt,
    });
    check(await admin.from("boost_purchases").update({ stripe_session_id: session.id }).eq("id", boost.id));
    return { url: session.url };
  }

  // ---------- Achat d'un article ----------
  if (body.type === "order") {
    if (listing.seller_id === user.id) throw new HttpError(400, "Vous ne pouvez pas acheter votre propre article");
    if (!["approved", "reserved"].includes(listing.status)) throw new HttpError(409, "Cet article n'est pas en vente");
    const { data: seller } = await admin.from("profiles").select("stripe_account_id, payouts_enabled").eq("id", listing.seller_id).single();
    if (!seller?.stripe_account_id || !seller.payouts_enabled) {
      throw new HttpError(409, "Le vendeur n'a pas encore activé ses paiements. Contactez-le par message.");
    }

    // Réservation : un seul acheteur à la fois pendant le paiement
    const now = new Date().toISOString();
    const reservedUntil = new Date(expiresAt * 1000).toISOString();
    const reserved = check(await admin.from("listings")
      .update({ status: "reserved", reserved_until: reservedUntil })
      .eq("id", listing.id)
      .or(`status.eq.approved,and(status.eq.reserved,reserved_until.lt.${now})`)
      .select("id"));
    if (!reserved?.length) throw new HttpError(409, "Cet article vient d'être réservé ou vendu");

    try {
      const itemCents = toCents(listing.price);
      const shipCents = toCents(listing.shipping_price);
      const feeCents = commissionCents(itemCents, s.commission_percent, s.commission_min);
      const order = check(await admin.from("orders").insert({
        listing_id: listing.id, listing_title: listing.title, buyer_id: user.id, seller_id: listing.seller_id,
        item_price: toEuros(itemCents), shipping_price: toEuros(shipCents), commission: toEuros(feeCents),
        total: toEuros(itemCents + shipCents), seller_amount: toEuros(itemCents + shipCents - feeCents),
      }).select().single());

      const photo = listing.photos?.[0]
        ? `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/listing-photos/${listing.photos[0]}` : undefined;
      const lineItems = [{
        quantity: 1,
        price_data: {
          currency: "eur", unit_amount: itemCents,
          product_data: { name: listing.title, description: `${listing.category} · ${listing.size} · ${listing.condition}`, ...(photo ? { images: [photo] } : {}) },
        },
      }];
      if (shipCents > 0) {
        lineItems.push({ quantity: 1, price_data: { currency: "eur", unit_amount: shipCents, product_data: { name: "Livraison", description: "Envoi par le vendeur" } } });
      }

      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        customer_email: user.email,
        locale: "fr",
        line_items: lineItems,
        shipping_address_collection: { allowed_countries: [...SHIPPING_COUNTRIES] },
        phone_number_collection: { enabled: true },
        metadata: { kind: "order", order_id: order.id },
        payment_intent_data: { transfer_group: order.id, metadata: { kind: "order", order_id: order.id } },
        success_url: `${siteUrl()}/#/paiement/ok?type=order&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${siteUrl()}/#/paiement/annule?annonce=${listing.id}`,
        expires_at: expiresAt,
      });
      check(await admin.from("orders").update({ stripe_session_id: session.id }).eq("id", order.id));
      return { url: session.url };
    } catch (e) {
      // Échec : on libère l'article
      await admin.from("listings").update({ status: "approved", reserved_until: null }).eq("id", listing.id).eq("status", "reserved");
      throw e;
    }
  }

  throw new HttpError(400, "Type de paiement inconnu");
}));
