// Calculs en centimes pour éviter les erreurs d'arrondi.
export const toCents = (euros: number | string) => Math.round(Number(euros) * 100);
export const toEuros = (cents: number) => Math.round(cents) / 100;
export const eur = (euros: number | string) =>
  Number(euros).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });

/** Commission prélevée sur le prix de l'article (hors frais de port). */
export function commissionCents(itemCents: number, percent: number, minEuros: number): number {
  const c = Math.max(Math.round(itemCents * percent / 100), toCents(minEuros));
  return Math.min(c, itemCents); // jamais plus que le prix de l'article
}
