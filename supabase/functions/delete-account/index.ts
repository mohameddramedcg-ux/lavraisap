// RGPD : suppression du compte et des données personnelles (droit à l'effacement).
// Les commandes sont conservées sans lien vers la personne : obligation comptable de 10 ans.
import { refundPaidBoosts } from "../_shared/boosts.ts";
import { admin, check, requireUser } from "../_shared/db.ts";
import { handler, HttpError } from "../_shared/http.ts";
import { stripe } from "../_shared/stripe.ts";

Deno.serve(handler(async (req, body) => {
  const user = await requireUser(req);
  if (body.confirm !== "SUPPRIMER") throw new HttpError(400, "Tapez SUPPRIMER pour confirmer");

  const { count: active } = await admin.from("orders").select("id", { count: "exact", head: true })
    .or(`buyer_id.eq.${user.id},seller_id.eq.${user.id}`).in("status", ["awaiting_payment", "paid", "shipped", "disputed"]);
  if (active) throw new HttpError(409, "Vous avez une commande en cours. Attendez qu'elle soit terminée pour supprimer votre compte.");

  // Mises en avant payées mais pas encore actives : remboursées
  const listings = check(await admin.from("listings").select("id").eq("seller_id", user.id));
  for (const l of listings ?? []) await refundPaidBoosts(l.id);

  // Photos
  const folder = user.id;
  const { data: files } = await admin.storage.from("listing-photos").list(folder, { limit: 1000 });
  if (files?.length) await admin.storage.from("listing-photos").remove(files.map((f) => `${folder}/${f.name}`));

  // Compte de versement Stripe : fermé s'il est vide (sinon Stripe le garde, obligation légale)
  const { data: profile } = await admin.from("profiles").select("stripe_account_id").eq("id", user.id).single();
  if (profile?.stripe_account_id) {
    try {
      await stripe.v2.core.accounts.close(profile.stripe_account_id, { applied_configurations: ["recipient"] });
    } catch {
      try { await stripe.accounts.del(profile.stripe_account_id); } catch (e) { console.warn("Compte Stripe conservé :", e); }
    }
  }

  // Supprime l'utilisateur ; le profil, les annonces et les conversations suivent (ON DELETE CASCADE)
  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error) throw new Error(error.message);
  return { ok: true };
}));
