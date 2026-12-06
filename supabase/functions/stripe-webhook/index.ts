// Reçoit les événements de Stripe : paiements terminés ou expirés, comptes vendeurs mis à jour, litiges.
import { onCheckoutCompleted } from "../_shared/checkout.ts";
import { admin, check } from "../_shared/db.ts";
import { esc, p, sendEmail } from "../_shared/email.ts";
import { json } from "../_shared/http.ts";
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
    const configured = [Deno.env.get("STRIPE_WEBHOOK_SECRET"), Deno.env.get("STRIPE_CONNECT_WEBHOOK_SECRET")].filter(Boolean).length;
    return json({
      error: configured === 0
        ? "Signature invalide : aucun secret de webhook (STRIPE_WEBHOOK_SECRET) n'est enregistré dans Supabase."
        : `Signature invalide : le secret whsec_ enregistré dans Supabase ne correspond pas à cette destination (${configured} secret(s) essayé(s)).`,
    }, 400);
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
    const detail = e instanceof Error ? e.message : String(e);
    return json({ error: `Erreur de traitement : ${detail.slice(0, 300)}` }, 500); // Stripe réessaiera
  }
  return json({ received: true });
});
