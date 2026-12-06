# Mettre LAVRAISAP en ligne — guide pas à pas

Ce guide vous accompagne de zéro jusqu'au site en ligne. Comptez une demi-journée.
Faites tout d'abord en **mode test** (aucun vrai paiement), puis passez en mode réel à l'étape 9.

Vous allez créer trois comptes :

| Service | À quoi il sert | Prix |
|---|---|---|
| [Supabase](https://supabase.com) | Base de données, comptes des membres, photos, fonctions serveur | Gratuit au départ, puis 25 $/mois |
| [Stripe](https://stripe.com/fr) | Paiements par carte, versements aux vendeurs | Pas d'abonnement ; environ 1,5 % + 0,25 € par paiement en Europe, plus 2 $ par mois et par vendeur actif pour les versements |
| [Resend](https://resend.com) | Envoi des e-mails (confirmation d'inscription, annonce validée, vente…) | Gratuit jusqu'à 3 000 e-mails par mois |

Vérifiez les tarifs à jour sur leurs sites. Il vous faudra aussi un **nom de domaine** (par exemple `lavraisap.fr`, environ 10 €/an),
indispensable pour que les e-mails arrivent bien et ne tombent pas en indésirables.

> **Les clés secrètes** (Stripe `sk_…`, Supabase `service_role`, Resend `re_…`) ne doivent jamais être envoyées
> à quelqu'un, publiées sur GitHub ou écrites dans `js/config.js`. Elles ne vont que dans les « secrets » Supabase (étape 6).

---

## 0. Avant de commencer : le statut

Pour encaisser des commissions et utiliser Stripe en mode réel, il vous faut une structure déclarée :
une micro-entreprise suffit pour démarrer ([autoentrepreneur.urssaf.fr](https://www.autoentrepreneur.urssaf.fr)).
Une place de marché a aussi quelques obligations (voir la liste à la fin du guide). Vous pouvez faire les étapes 1 à 8 en mode test sans attendre.

---

## 1. Créer le projet Supabase

1. Créez un compte sur [supabase.com](https://supabase.com), puis **New project**.
2. Nom : `lavraisap`. Choisissez un mot de passe de base de données solide et gardez-le.
   Région : **West EU (Paris)**, pour que les données restent en Europe.
3. Une fois le projet créé, ouvrez **Project Settings → API** et notez :
   - **Project URL** (`https://xxxx.supabase.co`) ;
   - la clé **anon public** ;
   - la clé **service_role** : secrète, elle ne servira qu'à l'étape 6 si vous en avez besoin.
   La partie `xxxx` de l'adresse est la **référence du projet** : elle reviendra plusieurs fois.

## 2. Créer la base de données

1. Dans Supabase, ouvrez **SQL Editor → New query**.
2. Copiez tout le contenu du fichier `supabase/migrations/20261206000000_init.sql`, collez-le, puis cliquez sur **Run**.
   Le message « Success. No rows returned » doit s'afficher.
3. Ouvrez une nouvelle requête et faites de même avec `supabase/migrations/20261207000000_droits_explicites.sql`
   (droits d'accès aux tables, indispensables sur les projets Supabase récents).

Ce script crée les tables, les règles de sécurité (un membre ne voit que ses commandes et ses messages, personne ne peut se publier
sans validation, le prix ne peut pas dépasser 80 % du prix initial…) et l'espace de stockage des photos.

## 3. Régler les connexions des membres

Dans **Authentication → URL Configuration** :

- **Site URL** : l'adresse du site, par exemple `https://mohameddramedcg-ux.github.io/lavraisap/`
  (ou `https://lavraisap.fr/` avec votre domaine).
- **Redirect URLs** : ajoutez la même adresse.

Dans **Authentication → Sign In / Providers → Email** : laissez **Confirm email** activé.

Vous pouvez traduire les e-mails d'inscription et de mot de passe oublié dans **Authentication → Emails → Templates**.
Par exemple, pour « Confirm signup » : objet `Confirmez votre inscription sur LAVRAISAP`, et dans le texte, gardez le lien `{{ .ConfirmationURL }}`.

## 4. Les e-mails avec Resend

1. Créez un compte sur [resend.com](https://resend.com).
2. **Domains → Add domain** : saisissez votre domaine, puis ajoutez chez votre fournisseur de domaine les enregistrements DNS indiqués.
   Attendez que le domaine soit vérifié.
3. **API Keys → Create API key** : notez la clé (`re_…`).
4. Pour que les e-mails de connexion partent aussi par Resend, allez dans Supabase **Authentication → Emails → SMTP Settings**,
   activez **Custom SMTP** et saisissez :
   - Host `smtp.resend.com`, Port `465`, Username `resend`, Password : votre clé `re_…` ;
   - Sender email : `ne-pas-repondre@votre-domaine.fr`, Sender name : `LAVRAISAP`.

## 5. Stripe : paiements et versements aux vendeurs

1. Créez un compte sur [stripe.com/fr](https://stripe.com/fr). Restez en **mode test** (bouton en haut à droite).
2. **Connect** : dans le menu, ouvrez Connect et cliquez sur **Get started**. Choisissez le modèle **Marketplace**,
   où les vendeurs utilisent des comptes **Express**. Renseignez le nom et le logo de LAVRAISAP dans **Settings → Connect → Branding** :
   c'est ce que verront vos vendeurs pendant leur inscription.
3. **Developers → API keys** : notez la **clé secrète** (`sk_test_…`).
4. **Developers → Webhooks**, créez **deux** destinations :

   | | Destination 1 | Destination 2 |
   |---|---|---|
   | Événements de | **Votre compte** | **Comptes connectés** |
   | URL | `https://xxxx.supabase.co/functions/v1/stripe-webhook` | la même |
   | Événements | `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `charge.dispute.created` | `account.updated` |
   | Secret de signature (`whsec_…`) | → `STRIPE_WEBHOOK_SECRET` | → `STRIPE_CONNECT_WEBHOOK_SECRET` |

## 6. Installer les fonctions serveur

Les fonctions serveur gèrent les paiements, la modération et les e-mails.

**Sans terminal (méthode conseillée)** : GitHub les installe automatiquement à chaque modification
(fichier `.github/workflows/deployer-fonctions.yml`).
1. Créez une clé d'accès sur https://supabase.com/dashboard/account/tokens (code `sbp_…`).
2. Sur GitHub : **Settings → Secrets and variables → Actions → New repository secret**, nom `SUPABASE_ACCESS_TOKEN`.
3. Dans Supabase, **Edge Functions → Secrets** : ajoutez les secrets listés ci-dessous (`SITE_URL`, `STRIPE_SECRET_KEY`, etc.).
4. Sur GitHub : **Actions → Déployer les fonctions Supabase → Run workflow**.

**Avec un terminal** : il faut un ordinateur avec [Node.js](https://nodejs.org) installé.
Dans un terminal, depuis le dossier du dépôt `lavraisap` (téléchargé avec `git clone https://github.com/mohameddramedcg-ux/lavraisap`) :

```sh
npx supabase login
npx supabase link --project-ref xxxx

npx supabase secrets set \
  SITE_URL="https://mohameddramedcg-ux.github.io/lavraisap" \
  STRIPE_SECRET_KEY="sk_test_..." \
  STRIPE_WEBHOOK_SECRET="whsec_..." \
  STRIPE_CONNECT_WEBHOOK_SECRET="whsec_..." \
  RESEND_API_KEY="re_..." \
  EMAIL_FROM="LAVRAISAP <ne-pas-repondre@votre-domaine.fr>" \
  ADMIN_EMAIL="votre-adresse@exemple.fr" \
  CRON_SECRET="une-longue-phrase-secrete-inventee"

npx supabase functions deploy
```

`SITE_URL` est l'adresse du site, sans `/` à la fin. `ADMIN_EMAIL` reçoit les alertes de litige.
`CRON_SECRET` est un mot de passe que vous inventez (au moins 30 caractères) : il sert à l'étape suivante.

## 7. La tâche quotidienne

Chaque jour, une tâche verse leur argent aux vendeurs quand l'acheteur n'a rien signalé 14 jours après l'expédition,
et libère les articles restés bloqués par un paiement abandonné.

1. Dans Supabase, **Database → Extensions** : activez `pg_cron` et `pg_net`.
2. Dans **SQL Editor**, exécutez ceci, après avoir remplacé `xxxx` et le secret :

```sql
select cron.schedule('lavraisap-quotidien', '0 4 * * *', $$
  select net.http_post(
    url     := 'https://xxxx.supabase.co/functions/v1/auto-release',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'une-longue-phrase-secrete-inventee'),
    body    := '{}'::jsonb
  );
$$);
```

## 8. Brancher le site et le tester

1. Dans le fichier `js/config.js`, renseignez `SUPABASE_URL`, `SUPABASE_ANON_KEY` (la clé **anon public**) et `CONTACT_EMAIL`.
2. Complétez les pages légales : cherchez `À COMPLÉTER` dans `mentions-legales.html`, `cgu.html` et `confidentialite.html`.
3. Publiez : le site est servi par GitHub Pages depuis la branche `main`
   (Settings → Pages → Source : « Deploy from a branch », branche `main`, dossier `/ (root)`).
   Il sera à l'adresse `https://mohameddramedcg-ux.github.io/lavraisap/`.
   Le dépôt est **privé** : avec un compte GitHub gratuit, GitHub Pages ne publie que les dépôts publics. Deux possibilités :
   - rendre le dépôt public (Settings → General → Danger Zone → Change visibility). C'est sans risque : il ne contient
     aucune clé secrète, seulement l'adresse Supabase et la clé publique ;
   - ou garder le dépôt privé et publier le site gratuitement avec [Cloudflare Pages](https://pages.cloudflare.com)
     ou [Netlify](https://www.netlify.com) : connectez votre compte GitHub, choisissez le dépôt `lavraisap`, sans commande de build,
     dossier de publication `/`. Indiquez alors cette nouvelle adresse dans `SITE_URL` (étape 6) et dans Supabase (étape 3).
4. **Devenez administrateur** : créez votre compte sur le site, confirmez l'e-mail, puis exécutez dans **SQL Editor** :

   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'votre-adresse@exemple.fr');
   ```

   Rechargez le site : l'onglet **Modération** apparaît.
5. **Testez tout le parcours** avec un deuxième compte (une autre adresse e-mail) :
   - Compte vendeur : **Mon compte → Activer mes versements**. En mode test, Stripe propose des données fictives ;
     utilisez le code de vérification `000000` et l'IBAN de test `FR1420041010050500013M02606`.
   - Déposez une annonce, payez une mise en avant avec la carte de test `4242 4242 4242 4242` (date future, n'importe quel code).
   - Validez l'annonce dans **Modération**.
   - Avec un compte acheteur, achetez l'article, puis côté vendeur, indiquez l'expédition dans **Ventes**.
   - Côté acheteur, confirmez la réception dans **Achats** : le virement au vendeur apparaît dans Stripe, rubrique **Connect → Transfers**.

## 9. Passer en mode réel

1. Dans Stripe, activez votre compte (informations sur l'entreprise, RIB), puis passez en **mode réel**.
2. Recréez les deux webhooks de l'étape 5 en mode réel (ils ont de nouveaux secrets).
3. Mettez à jour les secrets :

   ```sh
   npx supabase secrets set STRIPE_SECRET_KEY="sk_live_..." STRIPE_WEBHOOK_SECRET="whsec_..." STRIPE_CONNECT_WEBHOOK_SECRET="whsec_..."
   ```

Les vendeurs inscrits en mode test devront refaire leur activation des versements.

---

## Modifier les réglages

Commission, prix et durée des mises en avant, délai de clôture automatique : dans Supabase, **Table Editor → app_settings**,
modifiez la ligne unique. Le site et les fonctions serveur prennent en compte les nouvelles valeurs immédiatement.
Pensez à mettre à jour les montants dans `cgu.html`.

## Au quotidien

- **Modération** : les annonces en attente, les signalements, les litiges et les commandes en cours sont dans l'onglet Modération.
- Pour ajouter un autre modérateur, exécutez la requête de l'étape 8.4 avec son adresse e-mail.
- En cas de problème de paiement, consultez Stripe → **Payments**, et les journaux des fonctions dans Supabase → **Edge Functions → Logs**.

## Obligations légales d'une place de marché (à vérifier avec un professionnel)

- **Statut** déclaré, et mentions légales complètes.
- **CGU** relues par un juriste : les textes fournis sont une base, pas un avis juridique.
- **Médiateur de la consommation** : adhésion obligatoire dès que vous vendez un service (les mises en avant) à des particuliers.
- **DAC7** : déclaration annuelle à l'administration fiscale des vendeurs dépassant 30 ventes ou 2 000 € par an
  (via impots.gouv.fr, espace professionnel). Les montants sont dans la table `orders`.
- **DSA** (règlement sur les services numériques) : point de contact, signalement des contenus, décisions de modération motivées.
  Le site le prévoit déjà ; indiquez l'adresse de contact dans les mentions légales.
- **RGPD** : tenez un registre des traitements (modèle sur [cnil.fr](https://www.cnil.fr)). L'export et la suppression de compte sont déjà dans le site.
- **Comptabilité** : vos recettes sont les commissions et les mises en avant. Les rapports Stripe (Reports) vous aident à les retrouver.
