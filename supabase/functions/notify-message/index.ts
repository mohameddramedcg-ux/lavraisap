// Prévient le destinataire d'un nouveau message par e-mail (au plus un e-mail toutes les 15 minutes par conversation).
import { admin, emailOf, requireUser } from "../_shared/db.ts";
import { esc, p, sendEmail } from "../_shared/email.ts";
import { handler, HttpError, siteUrl } from "../_shared/http.ts";

Deno.serve(handler(async (req, body) => {
  const user = await requireUser(req);
  const { data: msg } = await admin.from("messages").select("*").eq("id", String(body.message_id ?? "")).maybeSingle();
  if (!msg || msg.sender_id !== user.id) throw new HttpError(404, "Message introuvable");
  if (Date.now() - Date.parse(msg.created_at) > 5 * 60000) return { sent: false };

  const { data: conv } = await admin.from("conversations").select("*, listings(title)").eq("id", msg.conversation_id).single();
  if (!conv) return { sent: false };
  const { count } = await admin.from("messages").select("id", { count: "exact", head: true })
    .eq("conversation_id", conv.id).eq("sender_id", user.id).neq("id", msg.id)
    .gt("created_at", new Date(Date.parse(msg.created_at) - 15 * 60000).toISOString());
  if (count) return { sent: false };

  const recipient = conv.buyer_id === user.id ? conv.seller_id : conv.buyer_id;
  const { data: sender } = await admin.from("profiles").select("display_name").eq("id", user.id).single();
  const excerpt = msg.body.length > 300 ? msg.body.slice(0, 300) + "…" : msg.body;
  await sendEmail(await emailOf(recipient), `Nouveau message de ${sender?.display_name ?? "un membre"}`,
    p(`À propos de <b>${esc(conv.listings?.title ?? "une annonce")}</b>${msg.offered_listing_id ? " (proposition d'échange)" : ""} :`) +
    p(`<i>« ${esc(excerpt)} »</i>`),
    { url: `${siteUrl()}/#/messages/${conv.id}`, label: "Répondre" });
  return { sent: true };
}));
