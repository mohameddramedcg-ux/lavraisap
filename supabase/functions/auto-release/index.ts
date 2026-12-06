// Tâche planifiée (une fois par jour) :
//  - verse le vendeur quand l'acheteur n'a ni confirmé ni signalé de problème X jours après l'expédition ;
//  - libère les articles restés « réservés » si un paiement a été abandonné sans notification de Stripe.
import { admin, check, emailOf, settings } from "../_shared/db.ts";
import { esc, p, sendEmail } from "../_shared/email.ts";
import { env, json } from "../_shared/http.ts";
import { releaseToSeller } from "../_shared/orders.ts";

Deno.serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== env("CRON_SECRET")) return json({ error: "Accès refusé" }, 401);
  const s = await settings();
  const limit = new Date(Date.now() - s.auto_release_days * 86400000).toISOString();
  const orders = check(await admin.from("orders").select("*").eq("status", "shipped").lt("shipped_at", limit));
  const done: string[] = [];
  for (const o of orders ?? []) {
    try {
      await releaseToSeller(o, `aucun problème signalé ${s.auto_release_days} jours après l'expédition`);
      await sendEmail(await emailOf(o.buyer_id), "Commande clôturée",
        p(`La commande <b>${esc(o.listing_title)}</b> a été clôturée automatiquement ${s.auto_release_days} jours après son expédition.`));
      done.push(o.id);
    } catch (e) { console.error(`Commande ${o.id} :`, e); }
  }

  const stale = new Date(Date.now() - 10 * 60000).toISOString();
  const freed = check(await admin.from("listings").update({ status: "approved", reserved_until: null })
    .eq("status", "reserved").lt("reserved_until", stale).select("id"));
  if (freed?.length) {
    await admin.from("orders").update({ status: "cancelled" }).in("listing_id", freed.map((l) => l.id)).eq("status", "awaiting_payment");
  }
  return json({ released: done.length, freed: freed?.length ?? 0 });
});
