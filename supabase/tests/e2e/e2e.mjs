// Test de bout en bout : Supabase local + fonctions serveur + faux Stripe.
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";

const URL = "http://127.0.0.1:54321";
const ANON = process.env.ANON, SERVICE = process.env.SERVICE;
const WHSEC = "whsec_testsecret";
const svc = createClient(URL, SERVICE, { auth: { persistSession: false } });
let failures = 0;
const ok = (label, cond, extra = "") => { console.log(`${cond ? "OK  " : "ÉCHEC"} ${label}${cond ? "" : " " + extra}`); if (!cond) failures++; };
const mock = async () => (await fetch("http://127.0.0.1:12111/__db")).json();
const lastSession = async () => { const d = await mock(); return Object.values(d.sessions).at(-1); };

async function user(email, name) {
  const { data, error } = await svc.auth.admin.createUser({ email, password: "motdepasse123", email_confirm: true, user_metadata: { display_name: name } });
  if (error) throw error;
  const c = createClient(URL, ANON, { auth: { persistSession: false } });
  const r = await c.auth.signInWithPassword({ email, password: "motdepasse123" });
  if (r.error) throw r.error;
  return { id: data.user.id, c };
}
async function fn(client, name, body) {
  const { data, error } = await client.functions.invoke(name, { body });
  if (error) { let m = error.message; try { m = (await error.context.json()).error; } catch {} return { error: m, status: error.context?.status }; }
  return data;
}
async function webhook(type, object, secret = WHSEC) {
  const payload = JSON.stringify({ id: "evt_" + crypto.randomUUID(), object: "event", type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
  const r = await fetch(`${URL}/functions/v1/stripe-webhook`, { method: "POST", headers: { "stripe-signature": `t=${t},v1=${sig}`, "Content-Type": "application/json" }, body: payload });
  return r.status;
}
const row = async (table, id) => (await svc.from(table).select("*").eq("id", id).single()).data;
async function newListing(seller, extra = {}) {
  const path = `${seller.id}/${crypto.randomUUID()}.jpg`;
  const up = await seller.c.storage.from("listing-photos").upload(path, Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { contentType: "image/jpeg" });
  if (up.error) throw up.error;
  const { data, error } = await seller.c.from("listings").insert({
    title: "Robe de soirée en wax", category: "Robe de soirée africaine", size: "M", condition: "Très bon état",
    description: "Robe longue en wax, portée une seule fois pour un mariage.", initial_price: 150, price: 50, shipping_price: 6,
    photos: [path], photo_min_side: 1200, ...extra
  }).select().single();
  if (error) throw error;
  return data;
}
async function buy(buyer, listing, pi) {
  const r = await fn(buyer.c, "create-checkout", { type: "order", listing_id: listing.id });
  const s = await lastSession();
  const status = await webhook("checkout.session.completed", {
    id: s.id, object: "checkout.session", payment_status: "paid", payment_intent: pi, metadata: s.metadata,
    customer_details: { name: "Kofi A.", phone: "+33600000000", email: "x@test.fr" },
    collected_information: { shipping_details: { name: "Kofi A.", address: { line1: "1 rue des Tests", postal_code: "75001", city: "Paris", country: "FR" } } }
  });
  return { r, s, status, order: (await svc.from("orders").select("*").eq("listing_id", listing.id).order("created_at", { ascending: false }).limit(1)).data[0] };
}

const admin = await user("admin@test.fr", "Équipe");
await svc.from("profiles").update({ role: "admin" }).eq("id", admin.id);
const seller = await user("vendeuse@test.fr", "Awa");
const buyer = await user("acheteur@test.fr", "Kofi");
const buyer2 = await user("acheteur2@test.fr", "Ama");

// ---------- Versements vendeur (Stripe Connect) ----------
const onb = await fn(seller.c, "connect-onboarding", { action: "start" });
ok("lien d'inscription Stripe Connect", onb.url?.includes("onboarding"), JSON.stringify(onb));
let prof = await row("profiles", seller.id);
ok("compte Stripe enregistré sur le profil", prof.stripe_account_id?.startsWith("acct_"));
await fetch("http://127.0.0.1:12111/__account", { method: "POST", body: new URLSearchParams({ id: prof.stripe_account_id }) });
ok("webhook account.updated accepté", (await webhook("account.updated", { id: prof.stripe_account_id, object: "account", payouts_enabled: true, capabilities: { transfers: "active" } })) === 200);
ok("versements activés", (await row("profiles", seller.id)).payouts_enabled === true);
ok("webhook avec mauvaise signature refusé", (await webhook("account.updated", { id: "x" }, "whsec_faux")) === 400);

// ---------- Dépôt + mise en avant + validation ----------
const L1 = await newListing(seller);
ok("annonce déposée en attente", L1.status === "pending");
const b1 = await fn(seller.c, "create-checkout", { type: "boost", listing_id: L1.id, boost_type: "home" });
ok("paiement de mise en avant créé", !!b1.url, JSON.stringify(b1));
let s = await lastSession();
ok("montant mise en avant 6,99 €", s.params["line_items[0][price_data][unit_amount]"] === "699");
await webhook("checkout.session.completed", { id: s.id, object: "checkout.session", payment_status: "paid", payment_intent: "pi_boost1", metadata: s.metadata });
const bp = (await svc.from("boost_purchases").select("*").eq("listing_id", L1.id)).data[0];
ok("mise en avant payée, en attente de validation", bp.status === "paid");
ok("un autre membre ne peut pas mettre en avant l'annonce", (await fn(buyer.c, "create-checkout", { type: "boost", listing_id: L1.id, boost_type: "home" })).status === 403);
ok("impossible d'acheter une annonce non validée", (await fn(buyer.c, "create-checkout", { type: "order", listing_id: L1.id })).error === "Cet article n'est pas en vente");
ok("un membre ne peut pas modérer", (await fn(seller.c, "moderate", { listing_id: L1.id, decision: "approve" })).status === 403);
ok("refus sans motif impossible", (await fn(admin.c, "moderate", { listing_id: L1.id, decision: "refuse", reasons: [] })).error === "Cochez au moins un motif");
const mod = await fn(admin.c, "moderate", { listing_id: L1.id, decision: "approve" });
ok("validation par l'équipe", mod.status === "approved", JSON.stringify(mod));
let l1 = await row("listings", L1.id);
ok("annonce en ligne et mise en avant sur l'accueil", l1.status === "approved" && l1.boost_type === "home" && new Date(l1.boost_until) > new Date(Date.now() + 6.9 * 86400000));
ok("mise en avant activée", (await row("boost_purchases", bp.id)).status === "active");
ok("double validation refusée", (await fn(admin.c, "moderate", { listing_id: L1.id, decision: "approve" })).status === 409);
const anon = createClient(URL, ANON, { auth: { persistSession: false } });
const home = await anon.from("listing_cards").select("id,is_home").eq("status", "approved");
ok("visible des visiteurs, à la une", home.data.length === 1 && home.data[0].is_home);

// ---------- Achat ----------
const p1 = await buy(buyer, L1, "pi_order1");
ok("page de paiement de l'achat", !!p1.r.url, JSON.stringify(p1.r));
ok("transfer_group et adresse demandée", p1.s.params["payment_intent_data[transfer_group]"] === p1.order.id && p1.s.params["shipping_address_collection[allowed_countries][0]"] === "FR");
ok("montants : 50 + 6 de port, commission 5, vendeur 51",
  +p1.order.item_price === 50 && +p1.order.shipping_price === 6 && +p1.order.commission === 5 && +p1.order.total === 56 && +p1.order.seller_amount === 51, JSON.stringify(p1.order));
ok("commande payée avec adresse", p1.order.status === "paid" && p1.order.shipping_address?.city === "Paris" && p1.order.stripe_charge_id === "ch_pi_order1");
l1 = await row("listings", L1.id);
ok("article vendu, retiré du catalogue", l1.status === "sold" && l1.boost_type === "none");
ok("un second acheteur ne peut plus acheter", (await fn(buyer2.c, "create-checkout", { type: "order", listing_id: L1.id })).status === 409);
ok("l'acheteur voit l'annonce vendue", !!(await buyer.c.from("listings").select("id").eq("id", L1.id).maybeSingle()).data);
ok("l'acheteur ne peut pas marquer comme expédié", (await fn(buyer.c, "order-action", { order_id: p1.order.id, action: "ship", carrier: "x" })).status === 403);
ok("expédition", (await fn(seller.c, "order-action", { order_id: p1.order.id, action: "ship", carrier: "Colissimo", tracking_number: "6A123" })).ok === true);
ok("le vendeur ne peut pas confirmer la réception", (await fn(seller.c, "order-action", { order_id: p1.order.id, action: "confirm" })).status === 403);
ok("réception confirmée", (await fn(buyer.c, "order-action", { order_id: p1.order.id, action: "confirm" })).ok === true);
let db = await mock();
const tr = db.transfers.at(-1);
ok("virement au vendeur : 51,00 € vers son compte, lié au paiement", tr?.amount === "5100" && tr.destination === prof.stripe_account_id && tr.source_transaction === "ch_pi_order1" && tr.transfer_group === p1.order.id, JSON.stringify(tr));
ok("commande terminée", (await row("orders", p1.order.id)).status === "completed");
ok("pas de double virement", (await fn(buyer.c, "order-action", { order_id: p1.order.id, action: "confirm" })).status === 409);

// ---------- Refus avec remboursement de la mise en avant ----------
const L2 = await newListing(seller);
await fn(seller.c, "create-checkout", { type: "boost", listing_id: L2.id, boost_type: "search" });
s = await lastSession();
await webhook("checkout.session.completed", { id: s.id, object: "checkout.session", payment_status: "paid", payment_intent: "pi_boost2", metadata: s.metadata });
await fn(admin.c, "moderate", { listing_id: L2.id, decision: "refuse", reasons: ["Photo floue", "motif inventé"], comment: "Merci de reprendre la photo" });
const l2 = await row("listings", L2.id);
ok("annonce refusée, motifs inconnus ignorés", l2.status === "refused" && l2.reasons.length === 1 && l2.reasons[0] === "Photo floue");
db = await mock();
ok("mise en avant remboursée", db.refunds.some((r) => r.payment_intent === "pi_boost2") && (await svc.from("boost_purchases").select("status").eq("listing_id", L2.id)).data[0].status === "refunded");
await seller.c.from("listings").update({ description: "Robe longue en wax, nouvelle photo prise à la lumière du jour." }).eq("id", L2.id);
ok("correction : l'annonce repart en validation", (await row("listings", L2.id)).status === "pending");

// ---------- Paiement abandonné ----------
const L3 = await newListing(seller);
await fn(admin.c, "moderate", { listing_id: L3.id, decision: "approve" });
await fn(buyer.c, "create-checkout", { type: "order", listing_id: L3.id });
ok("article réservé pendant le paiement", (await row("listings", L3.id)).status === "reserved");
s = await lastSession();
// le webhook d'expiration n'arrive qu'après l'heure d'expiration : on simule une réservation échue
await svc.from("listings").update({ reserved_until: new Date(Date.now() - 1000).toISOString() }).eq("id", L3.id);
await webhook("checkout.session.expired", { id: s.id, object: "checkout.session", metadata: s.metadata });
ok("paiement abandonné : article remis en vente", (await row("listings", L3.id)).status === "approved");
ok("commande annulée", (await svc.from("orders").select("status").eq("listing_id", L3.id)).data[0].status === "cancelled");

// ---------- Litige et remboursement par l'équipe ----------
const p4 = await buy(buyer, L3, "pi_order4");
ok("litige trop court refusé", (await fn(buyer.c, "order-action", { order_id: p4.order.id, action: "dispute", reason: "bof" })).status === 400);
await fn(buyer.c, "order-action", { order_id: p4.order.id, action: "dispute", reason: "Le colis n'est jamais arrivé." });
ok("litige ouvert", (await row("orders", p4.order.id)).status === "disputed");
ok("l'acheteur ne peut pas se rembourser lui-même", (await fn(buyer.c, "order-action", { order_id: p4.order.id, action: "refund" })).status === 403);
await fn(admin.c, "order-action", { order_id: p4.order.id, action: "refund" });
db = await mock();
ok("acheteur remboursé, article remis en vente", db.refunds.some((r) => r.payment_intent === "pi_order4") && (await row("orders", p4.order.id)).status === "refunded" && (await row("listings", L3.id)).status === "approved");

// ---------- Clôture automatique ----------
const p5 = await buy(buyer2, L3, "pi_order5");
await fn(seller.c, "order-action", { order_id: p5.order.id, action: "ship", carrier: "Mondial Relay" });
await svc.from("orders").update({ shipped_at: new Date(Date.now() - 15 * 86400000).toISOString() }).eq("id", p5.order.id);
const ar = await (await fetch(`${URL}/functions/v1/auto-release`, { method: "POST", headers: { "x-cron-secret": "cron-test-secret" } })).json();
ok("clôture automatique après 14 jours", ar.released === 1 && (await row("orders", p5.order.id)).status === "completed", JSON.stringify(ar));
ok("tâche planifiée protégée par un secret", (await fetch(`${URL}/functions/v1/auto-release`, { method: "POST" })).status === 401);

// ---------- Messagerie ----------
const L6 = await newListing(seller, { exchange: true });
await fn(admin.c, "moderate", { listing_id: L6.id, decision: "approve" });
const conv = (await buyer.c.from("conversations").insert({ listing_id: L6.id, seller_id: L6.seller_id }).select().single()).data;
const m1 = (await buyer.c.from("messages").insert({ conversation_id: conv.id, body: "Bonjour, est-elle disponible ?" }).select().single()).data;
ok("e-mail de notification du message", (await fn(buyer.c, "notify-message", { message_id: m1.id })).sent === true);
const m2 = (await buyer.c.from("messages").insert({ conversation_id: conv.id, body: "Et en taille L ?" }).select().single()).data;
ok("pas d'e-mail en rafale", (await fn(buyer.c, "notify-message", { message_id: m2.id })).sent === false);
ok("on ne peut pas notifier pour le message d'un autre", (await fn(seller.c, "notify-message", { message_id: m2.id })).status === 404);
ok("vendeuse : 2 messages non lus", (await seller.c.rpc("unread_count")).data === 2);

// ---------- Signalement + retrait ----------
await buyer.c.from("reports").insert({ listing_id: L6.id, reason: "Article hors thème" });
const rep = (await admin.c.from("reports").select("*").eq("status", "open")).data;
ok("l'équipe voit le signalement", rep.length === 1);
await fn(admin.c, "moderate", { action: "unpublish", listing_id: L6.id, reasons: ["Non-conformité avec les catégories autorisées (vêtements non africains ou hors thème)"] });
await fn(admin.c, "moderate", { action: "close_report", report_id: rep[0].id });
ok("annonce retirée et signalement classé", (await row("listings", L6.id)).status === "changes" && (await row("reports", rep[0].id)).status === "closed");

// ---------- RGPD ----------
const exp = (await buyer.c.rpc("export_my_data")).data;
ok("export des données", exp.orders.length === 3 && exp.messages.length === 2 && !("stripe_charge_id" in exp.orders[0]));
const pending = await buy(buyer, (await (async () => { const L = await newListing(seller); await fn(admin.c, "moderate", { listing_id: L.id, decision: "approve" }); return L; })()), "pi_order7");
ok("suppression refusée pendant une commande en cours", (await fn(buyer.c, "delete-account", { confirm: "SUPPRIMER" })).status === 409);
await fn(buyer.c, "order-action", { order_id: pending.order.id, action: "confirm" });
ok("suppression sans confirmation refusée", (await fn(buyer.c, "delete-account", { confirm: "oui" })).status === 400);
ok("suppression du compte", (await fn(buyer.c, "delete-account", { confirm: "SUPPRIMER" })).ok === true);
ok("utilisateur et profil effacés", !(await svc.auth.admin.getUserById(buyer.id)).data.user && !(await svc.from("profiles").select("id").eq("id", buyer.id).maybeSingle()).data);
const kept = (await svc.from("orders").select("buyer_id").eq("id", p1.order.id).single()).data;
ok("commandes conservées sans lien vers la personne", kept.buyer_id === null);
const sellerDel = await fn(seller.c, "delete-account", { confirm: "SUPPRIMER" });
ok("vendeuse supprimée : photos effacées du stockage", sellerDel.ok === true && ((await svc.storage.from("listing-photos").list(seller.id)).data || []).length === 0, JSON.stringify(sellerDel));

console.log(failures ? `\n${failures} test(s) en échec` : "\nTous les tests de bout en bout sont passés.");
process.exit(failures ? 1 : 0);
