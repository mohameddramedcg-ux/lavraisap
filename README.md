# LAVRAISAP — prototype

Plateforme de vente, d'échange et de mise en avant de vêtements africains et de tenues de soirée de seconde main.
Une seule page web (`index.html`), sans serveur. Les données sont enregistrées dans le navigateur (localStorage).

## Ce que couvre le cahier des charges

| Exigence | Où |
|---|---|
| 1. Validation manuelle des offres | Toute annonce déposée ou modifiée passe « En attente » ; seule la vue « Équipe LAVRAISAP » → Modération peut la publier |
| 2. Prix initial obligatoire et suggestion de prix | Formulaire « Vendre » : jauge verte (-70 %), orange (-50 %), rouge (-50 % à -20 %), prix conseillés en un clic, blocage au-delà de 80 % du prix initial |
| 3. Visibilité payante | Au dépôt ou depuis « Mes annonces » : remontée dans les résultats (2,99 €) ou page d'accueil et résultats (6,99 €), pendant 7 jours. Paiement simulé, remboursé si l'annonce est refusée |
| 4. Page Bonnes affaires | Uniquement les articles à -50 % ou plus, avec un code vert ou orange |
| 5. Motifs de refus | Liste à cocher dans la modération (photo et présentation), avec message au vendeur ; choix entre « Refuser » et « Demander une modification ». Les photos de moins de 600 px et les descriptions trop courtes sont signalées automatiquement |

Autres fonctions : catalogue avec recherche et filtres, fiche article, propositions d'échange, conseils photo au dépôt.

## Utilisation

Ouvrir `index.html` dans un navigateur. Le sélecteur « Vue » en haut à droite passe de l'espace membre à l'espace équipe (modération).
Des annonces de démonstration sont chargées au premier lancement ; le lien en bas de page les réinitialise.

## Pour passer en production

Ce prototype sert à valider le parcours. Une version en ligne demande en plus :
- un serveur et une base de données (annonces partagées entre utilisateurs) ;
- des comptes utilisateurs et un accès sécurisé à la modération ;
- un stockage des photos ;
- un prestataire de paiement (mises en avant, achats) ;
- une messagerie et des notifications (e-mail lors d'une validation ou d'un refus) ;
- les mentions légales, les CGU et la conformité RGPD.
