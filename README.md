# LAVRAISAP

Place de marché de vêtements africains et de tenues de soirée de seconde main : vente avec paiement sécurisé et commission,
échanges, annonces validées par l'équipe, mises en avant payantes.

**Pour mettre le site en ligne, suivez [MISE-EN-SERVICE.md](MISE-EN-SERVICE.md).**

## Ce que couvre le cahier des charges

| Exigence | Réalisation |
|---|---|
| 1. Validation manuelle des offres | Toute annonce déposée ou modifiée est « en attente ». Seule l'équipe (rôle admin) la publie, depuis l'onglet Modération. La base de données l'impose : un membre ne peut pas se publier lui-même. |
| 2. Prix initial et suggestion de prix | Prix d'achat initial obligatoire ; jauge verte (-70 %), orange (-50 %), rouge (-50 % à -20 %) ; prix conseillés en un clic ; prix au-delà de 80 % du prix initial refusé par le site et par la base. |
| 3. Visibilité payante | « Remontée dans les résultats » ou « Page d'accueil + résultats », 7 jours, payées par carte (Stripe), activées à la validation, remboursées si l'annonce est refusée. |
| 4. Page Bonnes affaires | Uniquement les articles à -50 % ou plus, en vert (-70 % et plus) ou orange. |
| 5. Motifs de refus | Liste à cocher en modération, message au vendeur, choix entre refus et demande de modification ; le vendeur reçoit un e-mail avec les motifs et peut corriger. Photos en basse résolution signalées automatiquement. |

En plus : comptes membres, paiement sécurisé (l'argent est versé au vendeur après confirmation de réception, ou automatiquement 14 jours après l'expédition),
commission configurable (10 % par défaut), suivi d'expédition, litiges arbitrés par l'équipe, messagerie et propositions d'échange,
signalement d'annonces, e-mails automatiques, export et suppression des données (RGPD), pages légales.

## Organisation des fichiers

```
index.html, css/, js/          le site (pages statiques, servies par GitHub Pages)
js/config.js                   adresse du projet Supabase et clé publique — à renseigner
js/vendor/supabase-js.mjs      bibliothèque Supabase, intégrée pour ne dépendre d'aucun service tiers
mentions-legales.html, cgu.html, confidentialite.html   pages légales (champs « À COMPLÉTER »)
demo/                          le prototype de démonstration, sans serveur
supabase/migrations/           schéma de la base de données et règles de sécurité
supabase/functions/            fonctions serveur : paiements Stripe, modération, commandes, e-mails, RGPD
supabase/tests/                tests automatiques (règles de sécurité, parcours complet)
MISE-EN-SERVICE.md             guide de mise en ligne
```

## Fonctionnement des paiements

1. L'acheteur paie sur la page Stripe ; l'article lui est réservé 30 minutes.
2. L'argent reste sur le compte Stripe de LAVRAISAP. Le vendeur reçoit l'adresse de livraison et expédie l'article.
3. Quand l'acheteur confirme la réception (ou 14 jours après l'expédition sans problème signalé), la part du vendeur
   (prix + port − commission) est virée sur son compte Stripe Connect, puis sur son compte bancaire.
4. En cas de litige, l'équipe décide de rembourser l'acheteur ou de payer le vendeur.

## Tests

- `supabase/tests/run.sh` : 38 tests des règles de sécurité de la base, sur un Postgres local.
- `supabase/tests/e2e/` : 57 tests du parcours complet, sur un Supabase local avec un faux serveur Stripe (voir son README).

## Application installable

Le site est une application web installable (PWA) : `manifest.webmanifest`, `sw.js` et le dossier `icons/`.
Sur Android, le navigateur propose « Installer l'application » ; sur iPhone, Safari → Partager → « Sur l'écran d'accueil ».
Un bandeau sur mobile et un lien en bas de page guident le visiteur. Les fichiers du site sont servis « réseau d'abord » :
une mise à jour est visible tout de suite, la copie locale ne sert que hors connexion.

