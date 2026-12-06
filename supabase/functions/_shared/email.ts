// Envoi des e-mails avec Resend (https://resend.com).
// Sans clé RESEND_API_KEY, les e-mails sont seulement écrits dans les journaux.
import { siteUrl } from "./http.ts";

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function layout(title: string, bodyHtml: string, cta?: { url: string; label: string }) {
  return `<!DOCTYPE html><html lang="fr"><body style="margin:0;background:#fbf7f2;font-family:Arial,Helvetica,sans-serif;color:#1f1a17">
  <div style="max-width:560px;margin:0 auto;padding:24px">
    <div style="height:6px;background:repeating-linear-gradient(45deg,#b4441f 0 10px,#d79b2b 10px 20px,#1e4d3b 20px 30px,#d79b2b 30px 40px);border-radius:3px"></div>
    <h1 style="font-size:22px;letter-spacing:.06em;margin:18px 0 4px">LAVRAI<span style="color:#d79b2b">SAP</span></h1>
    <div style="background:#fff;border-radius:12px;padding:22px;margin-top:12px">
      <h2 style="font-size:18px;margin:0 0 12px">${esc(title)}</h2>
      ${bodyHtml}
      ${cta ? `<p style="margin:22px 0 4px"><a href="${esc(cta.url)}" style="background:#b4441f;color:#fff;text-decoration:none;padding:11px 18px;border-radius:8px;font-weight:bold;display:inline-block">${esc(cta.label)}</a></p>` : ""}
    </div>
    <p style="font-size:12px;color:#6f645c;margin-top:16px">Vous recevez cet e-mail car vous avez un compte sur LAVRAISAP.
      <a href="${esc(siteUrl())}/#/compte" style="color:#6f645c">Gérer mon compte</a></p>
  </div></body></html>`;
}

export async function sendEmail(to: string | null, title: string, bodyHtml: string, cta?: { url: string; label: string }) {
  if (!to) return;
  const key = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM") ?? "LAVRAISAP <onboarding@resend.dev>";
  if (!key) {
    console.log(`[e-mail non envoyé, RESEND_API_KEY absente] ${to} : ${title}`);
    return;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject: `${title} — LAVRAISAP`, html: layout(title, bodyHtml, cta) }),
    });
    if (!res.ok) console.error("Resend :", res.status, await res.text());
  } catch (e) {
    // Un e-mail raté ne doit jamais faire échouer l'opération principale
    console.error("Resend :", e);
  }
}

export const p = (html: string) => `<p style="margin:0 0 10px;line-height:1.5">${html}</p>`;
export const ul = (items: string[]) =>
  `<ul style="margin:0 0 10px;padding-left:20px;line-height:1.5">${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
