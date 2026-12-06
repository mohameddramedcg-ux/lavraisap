// Décision de l'équipe sur une annonce en attente (sections 1 et 5) et signalements.
import { activatePaidBoosts, refundPaidBoosts } from "../_shared/boosts.ts";
import { admin, check, emailOf, requireAdmin } from "../_shared/db.ts";
import { esc, p, sendEmail, ul } from "../_shared/email.ts";
import { handler, HttpError, siteUrl } from "../_shared/http.ts";
import { eur } from "../_shared/money.ts";
import { REASONS } from "../_shared/rules.ts";

Deno.serve(handler(async (req, body) => {
  const moderator = await requireAdmin(req);

  if (body.action === "close_report") {
    check(await admin.from("reports").update({ status: "closed" }).eq("id", String(body.report_id ?? "")));
    return { ok: true };
  }

  // Retrait d'une annonce en ligne (après signalement par exemple)
  if (body.action === "unpublish") {
    const reasons: string[] = Array.isArray(body.reasons) ? body.reasons.filter((r: string) => REASONS.includes(r)) : [];
    const comment = String(body.comment ?? "").slice(0, 2000);
    const rows = check(await admin.from("listings").update({ status: "changes", reasons, moderator_comment: comment })
      .eq("id", String(body.listing_id ?? "")).eq("status", "approved").select());
    if (!rows?.length) throw new HttpError(409, "Annonce introuvable ou déjà hors ligne");
    check(await admin.from("moderation_log").insert({ listing_id: rows[0].id, admin_id: moderator.id, decision: "unpublish", reasons, comment }));
    await sendEmail(await emailOf(rows[0].seller_id), "Votre annonce a été retirée du catalogue",
      p(`Votre annonce <b>${esc(rows[0].title)}</b> a été mise hors ligne par l'équipe.`) +
      (reasons.length ? ul(reasons) : "") + (comment ? p(`<i>« ${esc(comment)} »</i>`) : "") +
      p("Vous pouvez la corriger et la renvoyer pour validation."),
      { url: `${siteUrl()}/#/mes-annonces`, label: "Corriger mon annonce" });
    return { ok: true };
  }

  const decision = String(body.decision ?? "");
  if (!["approve", "changes", "refuse"].includes(decision)) throw new HttpError(400, "Décision inconnue");
  const reasons: string[] = Array.isArray(body.reasons) ? body.reasons.filter((r: string) => REASONS.includes(r)) : [];
  const comment = String(body.comment ?? "").trim().slice(0, 2000);
  if (decision !== "approve" && reasons.length === 0) throw new HttpError(400, "Cochez au moins un motif");

  const status = { approve: "approved", changes: "changes", refuse: "refused" }[decision]!;
  const patch = decision === "approve"
    ? { status, reasons: [], moderator_comment: "", published_at: new Date().toISOString() }
    : { status, reasons, moderator_comment: comment };
  const rows = check(await admin.from("listings").update(patch)
    .eq("id", String(body.listing_id ?? "")).eq("status", "pending").select());
  const listing = rows?.[0];
  if (!listing) throw new HttpError(409, "Cette annonce n'est plus en attente (déjà traitée ?)");

  check(await admin.from("moderation_log").insert({ listing_id: listing.id, admin_id: moderator.id, decision, reasons, comment }));

  const to = await emailOf(listing.seller_id);
  if (decision === "approve") {
    await activatePaidBoosts(listing.id);
    await sendEmail(to, "Votre annonce est en ligne",
      p(`Bonne nouvelle : <b>${esc(listing.title)}</b> a été validée par l'équipe et est maintenant visible de tous.`),
      { url: `${siteUrl()}/#/annonce/${listing.id}`, label: "Voir mon annonce" });
  } else {
    const refunded = decision === "refuse" ? await refundPaidBoosts(listing.id) : 0;
    await sendEmail(to, decision === "refuse" ? "Votre annonce n'a pas été acceptée" : "Votre annonce est presque prête",
      p(decision === "refuse"
        ? `Votre annonce <b>${esc(listing.title)}</b> n'a pas pu être publiée, pour les raisons suivantes :`
        : `Avant de publier <b>${esc(listing.title)}</b>, merci d'apporter ces corrections :`) +
      ul(reasons) +
      (comment ? p(`Message de l'équipe : <i>« ${esc(comment)} »</i>`) : "") +
      (refunded ? p(`La mise en avant que vous aviez payée (${eur(refunded)}) vous est remboursée.`) : "") +
      p("Vous pouvez modifier votre annonce et la renvoyer pour validation."),
      { url: `${siteUrl()}/#/mes-annonces`, label: "Modifier mon annonce" });
  }
  return { ok: true, status };
}));
