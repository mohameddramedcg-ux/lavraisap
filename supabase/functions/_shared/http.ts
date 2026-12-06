// Outils communs : réponses JSON, CORS, erreurs lisibles par le site.
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

// deno-lint-ignore no-explicit-any
type Handler = (req: Request, body: any) => Promise<unknown>;

/** Enveloppe une fonction : gère OPTIONS, lit le JSON et transforme les erreurs en réponses. */
export function handler(fn: Handler) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (req.method !== "POST") return json({ error: "Méthode non autorisée" }, 405);
    try {
      let body = {};
      const text = await req.text();
      if (text) {
        try { body = JSON.parse(text); } catch { throw new HttpError(400, "Requête invalide"); }
      }
      return json(await fn(req, body) ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      // Les refus de Stripe expliquent le problème (réglage manquant, donnée refusée) : on les affiche.
      const err = e as { type?: string; message?: string };
      if (typeof err?.type === "string" && err.type.startsWith("Stripe") && err.message) {
        return json({ error: `Stripe : ${err.message}` }, 502);
      }
      const detail = e instanceof Error ? `${e.name} : ${e.message}` : String(e);
      return json({ error: `Erreur interne, réessayez dans un instant. (${detail.slice(0, 300)})` }, 500);
    }
  };
}

export function env(name: string, fallback?: string): string {
  const v = Deno.env.get(name) ?? fallback;
  if (v === undefined) throw new Error(`Variable d'environnement manquante : ${name}`);
  return v;
}

export const siteUrl = () => env("SITE_URL").replace(/\/+$/, "");
