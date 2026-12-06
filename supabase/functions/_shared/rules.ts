// Règles du cahier des charges partagées par les fonctions serveur.

// Section 5 : motifs de refus ou de demande de modification
export const REASONS = [
  "Photo de mauvaise qualité (résolution trop basse, mal cadrée)",
  "Photo floue",
  "Photo prise en position assise (non adaptée pour valoriser le vêtement)",
  "Photo trop éloignée (le vêtement n'est pas visible correctement)",
  "Photo de groupe (difficile d'identifier l'article concerné)",
  "Photo coupée où seule une partie du vêtement est visible",
  "Présentation négligée ou arrière-plan trop chargé",
  "Mauvais éclairage (rendant les couleurs peu fidèles)",
  "Absence d'informations essentielles dans la description",
  "Non-conformité avec les catégories autorisées (vêtements non africains ou hors thème)",
];

export const BOOST_LABELS: Record<string, string> = {
  search: "Remontée dans les résultats",
  home: "Page d'accueil et résultats",
};

// Pays de livraison acceptés au paiement
export const SHIPPING_COUNTRIES = ["FR", "BE", "LU", "MC"] as const;

export const RESERVATION_MINUTES = 30;
