# Test de bout en bout

Rejoue tout le parcours (versements vendeur, dépôt, mise en avant, validation, achat, expédition,
virement au vendeur, refus et remboursement, litige, clôture automatique, messagerie, signalement,
export et suppression de compte) sur un Supabase local, avec un faux serveur Stripe.
Aucun vrai paiement, aucun compte Stripe nécessaire.

Prérequis : Docker, Node.js 20 ou plus, et la CLI Supabase (`npm i -g supabase`).

```sh
cd lavraisap                                      # dossier du dépôt
supabase start                                   # base locale + migration
node supabase/tests/e2e/mock-stripe.mjs &        # faux Stripe sur le port 12111
supabase functions serve --env-file supabase/tests/e2e/functions.env.example &
cd supabase/tests/e2e && npm install
ANON=<anon key> SERVICE=<service_role key> npm test   # clés affichées par « supabase status »
```

Avant de relancer : `supabase db reset` pour repartir d'une base vide.
