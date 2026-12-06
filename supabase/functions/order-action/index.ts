// Suivi d'une commande : expédition, réception, litige, et décisions de l'équipe.
import { admin, check, emailOf, requireUser } from "../_shared/db.ts";
import { esc, p, sendEmail } from "../_shared/email.ts";
import { handler, HttpError, siteUrl } from "../_shared/http.ts";
import { getOrder, refundBuyer, releaseToSeller } from "../_shared/orders.ts";

Deno.serve(handler(async (req, body) => {
  const user = await requireUser(req);
  const order = await getOrder(String(body.order_id ?? ""));
  const { data: me } = await admin.from("profiles").select("role").eq("id", user.id).single();
  const isAdmin = me?.role === "admin";
  const isBuyer = order.buyer_id === user.id;
  const isSeller = order.seller_id === user.id;
  const action = String(body.action ?? "");

  switch (action) {
    case "ship": {
      if (!isSeller) throw new HttpError(403, "Réservé au vendeur");
      if (order.status !== "paid") throw new HttpError(409, "Cette commande n'est pas à expédier");
      const carrier = String(body.carrier ?? "").trim().slice(0, 60);
      const tracking = String(body.tracking_number ?? "").trim().slice(0, 80);
      if (!carrier) throw new HttpError(400, "Indiquez le transporteur");
      check(await admin.from("orders").update({ status: "shipped", carrier, tracking_number: tracking || null, shipped_at: new Date().toISOString() }).eq("id", order.id));
      await sendEmail(await emailOf(order.buyer_id), "Votre article est en route",
        p(`<b>${esc(order.listing_title)}</b> a été expédié par ${esc(carrier)}.`) +
        (tracking ? p(`Numéro de suivi : <b>${esc(tracking)}</b>`) : "") +
        p("Dès réception, confirmez-la sur le site : c'est ce qui déclenche le paiement du vendeur. En cas de problème, signalez-le avant de confirmer."),
        { url: `${siteUrl()}/#/achats`, label: "Confirmer la réception" });
      return { ok: true };
    }

    case "confirm": {
      if (!isBuyer) throw new HttpError(403, "Réservé à l'acheteur");
      if (!["paid", "shipped"].includes(order.status)) throw new HttpError(409, "Cette commande ne peut pas être confirmée");
      await releaseToSeller(order, "réception confirmée par l'acheteur");
      return { ok: true };
    }

    case "dispute": {
      if (!isBuyer) throw new HttpError(403, "Réservé à l'acheteur");
      if (!["paid", "shipped"].includes(order.status)) throw new HttpError(409, "Cette commande ne peut plus faire l'objet d'un litige");
      const reason = String(body.reason ?? "").trim().slice(0, 2000);
      if (reason.length < 10) throw new HttpError(400, "Décrivez le problème en quelques mots");
      check(await admin.from("orders").update({ status: "disputed", dispute_reason: reason }).eq("id", order.id));
      const msg = p(`Un problème a été signalé sur la commande <b>${esc(order.listing_title)}</b> :`) + p(`<i>« ${esc(reason)} »</i>`);
      await sendEmail(Deno.env.get("ADMIN_EMAIL") ?? null, "Litige à traiter", msg, { url: `${siteUrl()}/#/moderation`, label: "Traiter le litige" });
      await sendEmail(await emailOf(order.seller_id), "Un problème a été signalé",
        msg + p("Le paiement est suspendu le temps que l'équipe LAVRAISAP examine la situation. Vous pouvez répondre à l'acheteur par la messagerie."),
        { url: `${siteUrl()}/#/ventes`, label: "Voir la commande" });
      return { ok: true };
    }

    case "seller_cancel": {
      if (!isSeller) throw new HttpError(403, "Réservé au vendeur");
      if (order.status !== "paid") throw new HttpError(409, "Une commande expédiée ne peut plus être annulée par le vendeur");
      await refundBuyer(order, "annulée par le vendeur");
      return { ok: true };
    }

    case "release": {
      if (!isAdmin) throw new HttpError(403, "Réservé à l'équipe");
      await releaseToSeller(order, "décision de l'équipe LAVRAISAP");
      return { ok: true };
    }

    case "refund": {
      if (!isAdmin) throw new HttpError(403, "Réservé à l'équipe");
      await refundBuyer(order, "décision de l'équipe LAVRAISAP");
      return { ok: true };
    }
  }
  throw new HttpError(400, "Action inconnue");
}));
