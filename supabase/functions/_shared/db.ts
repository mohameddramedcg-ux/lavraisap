import { createClient, type User } from "npm:@supabase/supabase-js@2";
import { env, HttpError } from "./http.ts";

/** Client « service_role » : contourne les règles d'accès, à n'utiliser que côté serveur. */
// Clé serveur : l'ancienne clé « service_role » si le projet la fournit, sinon la nouvelle clé secrète (sb_secret_…).
function serverKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}") as Record<string, string>;
    const key = keys.default ?? Object.values(keys)[0];
    if (key) return key;
  } catch { /* format inattendu */ }
  return env("SUPABASE_SERVICE_ROLE_KEY");
}

export const admin = createClient(env("SUPABASE_URL"), serverKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

export async function requireUser(req: Request): Promise<User> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Connexion requise");
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Session expirée, reconnectez-vous");
  return data.user;
}

export async function requireAdmin(req: Request): Promise<User> {
  const user = await requireUser(req);
  const { data } = await admin.from("profiles").select("role").eq("id", user.id).single();
  if (data?.role !== "admin") throw new HttpError(403, "Réservé à l'équipe LAVRAISAP");
  return user;
}

export async function emailOf(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const { data } = await admin.auth.admin.getUserById(userId);
  return data.user?.email ?? null;
}

export interface Settings {
  commission_percent: number;
  commission_min: number;
  boost_search_price: number;
  boost_home_price: number;
  boost_days: number;
  auto_release_days: number;
}

export async function settings(): Promise<Settings> {
  const { data, error } = await admin.from("app_settings").select("*").eq("id", 1).single();
  if (error || !data) throw new Error("Réglages introuvables");
  return {
    commission_percent: Number(data.commission_percent),
    commission_min: Number(data.commission_min),
    boost_search_price: Number(data.boost_search_price),
    boost_home_price: Number(data.boost_home_price),
    boost_days: Number(data.boost_days),
    auto_release_days: Number(data.auto_release_days),
  };
}

/** Lève une erreur Supabase sous forme d'exception. */
export function check<T>(res: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (res.error) throw new Error(res.error.message);
  return res.data as NonNullable<T>;
}
