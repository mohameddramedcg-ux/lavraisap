-- Tests des règles d'accès. À lancer après supabase_stub.sql et la migration :
--   psql -v ON_ERROR_STOP=1 -f supabase_stub.sql -f ../migrations/*.sql -f rls_test.sql
-- Chaque test qui échoue arrête le script avec un message.
\set QUIET on
\pset tuples_only on
\pset format unaligned
set client_min_messages = warning;

create function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', case when uid is null then 'anon' else 'authenticated' end)::text, false);
  if uid is null then execute 'set role anon'; else execute 'set role authenticated'; end if;
end $$;

create function pg_temp.as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  execute 'set role service_role';
end $$;

create function pg_temp.must_fail(label text, q text) returns void language plpgsql as $$
begin
  begin
    execute q;
  exception when others then
    raise notice 'OK   refusé : % (%)', label, sqlerrm;
    return;
  end;
  raise exception 'ÉCHEC : « % » aurait dû être refusé', label;
end $$;

create function pg_temp.check(label text, ok boolean) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'ÉCHEC : %', label; end if;
  raise notice 'OK   %', label;
end $$;

set client_min_messages = notice;

-- Utilisateurs
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@test.fr', '{"display_name":"Équipe"}'),
  ('00000000-0000-0000-0000-00000000000b', 'vendeuse@test.fr', '{"display_name":"Awa"}'),
  ('00000000-0000-0000-0000-00000000000c', 'acheteur@test.fr', '{}');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000000a';
select pg_temp.check('profil créé automatiquement', (select count(*) = 3 from public.profiles));
select pg_temp.check('nom par défaut tiré de l''e-mail', (select display_name = 'acheteur' from public.profiles where id = '00000000-0000-0000-0000-00000000000c'));

-- ---------- Profils ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.must_fail('se donner le rôle admin', $q$update public.profiles set role = 'admin' where id = auth.uid()$q$);
select pg_temp.must_fail('lire le compte Stripe des autres', $q$select stripe_account_id from public.profiles$q$);
update public.profiles set display_name = 'Awa K.' where id = auth.uid();
select pg_temp.check('changer son nom', (select display_name = 'Awa K.' from public.profiles where id = auth.uid()));
select pg_temp.check('my_profile renvoie son e-mail', (select email = 'vendeuse@test.fr' and role = 'member' from public.my_profile()));

-- ---------- Annonces ----------
select pg_temp.must_fail('prix supérieur à 80 % du prix initial', $q$
  insert into public.listings (title, category, size, condition, description, initial_price, price, photos)
  values ('Robe en wax', 'Pagne / Wax', 'M', 'Bon état', 'Une description suffisamment longue pour passer.', 100, 81, '{a.jpg}')$q$);
select pg_temp.must_fail('catégorie hors thème', $q$
  insert into public.listings (title, category, size, condition, description, initial_price, price, photos)
  values ('Jean slim', 'Jeans', 'M', 'Bon état', 'Une description suffisamment longue pour passer.', 100, 50, '{a.jpg}')$q$);
select pg_temp.must_fail('annonce sans photo', $q$
  insert into public.listings (title, category, size, condition, description, initial_price, price, photos)
  values ('Robe en wax', 'Pagne / Wax', 'M', 'Bon état', 'Une description suffisamment longue pour passer.', 100, 50, '{}')$q$);

insert into public.listings (id, title, category, size, condition, description, initial_price, price, photos, status, boost_type, boost_until)
values ('10000000-0000-0000-0000-000000000001', 'Robe de soirée wax', 'Robe de soirée africaine', 'M', 'Très bon état',
        'Robe longue en wax, portée une seule fois pour un mariage.', 180, 80, '{b/1.jpg}', 'approved', 'home', now() + interval '1 year');
select pg_temp.check('une nouvelle annonce est toujours « en attente », sans mise en avant',
  (select status = 'pending' and boost_type = 'none' and boost_until is null from public.listings where id = '10000000-0000-0000-0000-000000000001'));
select pg_temp.check('prix à exactement 80 % accepté', true);
insert into public.listings (title, category, size, condition, description, initial_price, price, photos)
values ('Boubou bazin', 'Boubou', 'XL', 'Bon état', 'Grand boubou en bazin riche, brodé à la main.', 100, 80, '{b/2.jpg}');

select pg_temp.must_fail('se publier soi-même', $q$update public.listings set status = 'approved' where id = '10000000-0000-0000-0000-000000000001'$q$);
select pg_temp.must_fail('s''offrir une mise en avant', $q$update public.listings set boost_until = now() + interval '9 days' where id = '10000000-0000-0000-0000-000000000001'$q$);

-- L'acheteur ne voit pas l'annonce en attente
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.check('annonce en attente invisible des autres membres', (select count(*) = 0 from public.listings));
select pg_temp.as_user(null);
select pg_temp.check('annonce en attente invisible des visiteurs', (select count(*) = 0 from public.listing_cards));
select pg_temp.must_fail('un visiteur ne peut pas déposer d''annonce', $q$
  insert into public.listings (title, category, size, condition, description, initial_price, price, photos)
  values ('Robe en wax', 'Pagne / Wax', 'M', 'Bon état', 'Une description suffisamment longue pour passer.', 100, 50, '{a.jpg}')$q$);

-- L'admin voit tout ; la publication se fait côté serveur (service_role)
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check('l''équipe voit les annonces en attente', (select count(*) = 2 from public.listings where status = 'pending'));
select pg_temp.as_service();
update public.listings set status = 'approved', published_at = now(), boost_type = 'home', boost_until = now() + interval '7 days'
  where id = '10000000-0000-0000-0000-000000000001';
reset role;

select pg_temp.as_user(null);
select pg_temp.check('annonce validée visible des visiteurs, avec mise en avant',
  (select count(*) = 1 and bool_and(is_home) and bool_and(price_ratio = 0.4444) from public.listing_cards));

-- Le vendeur modifie le prix : retour en validation
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
update public.listings set price = 70 where id = '10000000-0000-0000-0000-000000000001';
select pg_temp.check('une modification renvoie l''annonce en validation',
  (select status = 'pending' from public.listings where id = '10000000-0000-0000-0000-000000000001'));
select pg_temp.as_service();
update public.listings set status = 'approved' where id = '10000000-0000-0000-0000-000000000001';
reset role;

-- Un autre membre ne peut pas toucher l'annonce
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
update public.listings set price = 1 where id = '10000000-0000-0000-0000-000000000001';
delete from public.listings where id = '10000000-0000-0000-0000-000000000001';
select pg_temp.check('un autre membre ne peut ni modifier ni supprimer',
  (select price = 70 from public.listings where id = '10000000-0000-0000-0000-000000000001'));

-- ---------- Commandes et mises en avant : pas d'écriture depuis le navigateur ----------
select pg_temp.must_fail('créer une commande sans payer', $q$
  insert into public.orders (listing_title, buyer_id, seller_id, item_price, shipping_price, commission, total, seller_amount, status)
  values ('x', auth.uid(), auth.uid(), 1, 0, 0, 1, 1, 'paid')$q$);
select pg_temp.must_fail('s''attribuer une mise en avant payée', $q$
  insert into public.boost_purchases (listing_id, user_id, boost_type, days, amount, status)
  values ('10000000-0000-0000-0000-000000000001', auth.uid(), 'home', 7, 0, 'paid')$q$);
update public.app_settings set commission_percent = 0;
select pg_temp.check('la commission est inchangée', (select commission_percent = 10 from public.app_settings));

-- ---------- Messagerie ----------
insert into public.conversations (listing_id, seller_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c');
select pg_temp.check('le vendeur de la conversation est imposé par l''annonce',
  (select seller_id = '00000000-0000-0000-0000-00000000000b' from public.conversations));
insert into public.messages (conversation_id, body) select id, 'Bonjour, est-elle encore disponible ?' from public.conversations;
select pg_temp.check('l''acheteur voit son message', (select count(*) = 1 from public.messages));
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check('la vendeuse a 1 message non lu', (select public.unread_count() = 1));
update public.messages set read_at = now();
select pg_temp.check('la vendeuse marque le message comme lu', (select public.unread_count() = 0));
select pg_temp.must_fail('réécrire le message d''un autre', $q$update public.messages set body = 'modifié'$q$);
select pg_temp.must_fail('s''écrire à soi-même', $q$insert into public.conversations (listing_id, seller_id) values ('10000000-0000-0000-0000-000000000001', auth.uid())$q$);
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000d', 'curieux@test.fr');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select pg_temp.check('un tiers ne voit pas la conversation', (select count(*) = 0 from public.messages) and (select count(*) = 0 from public.conversations));
select pg_temp.must_fail('écrire dans la conversation des autres', $q$
  insert into public.messages (conversation_id, body) values ((select id from public.conversations limit 1), 'spam')$q$);

-- ---------- Signalements ----------
insert into public.reports (listing_id, reason, status) values ('10000000-0000-0000-0000-000000000001', 'Photo hors sujet', 'closed');
select pg_temp.check('un signalement est toujours ouvert', (select status = 'open' from public.reports));

-- ---------- Stockage ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into storage.objects (bucket_id, name) values ('listing-photos', '00000000-0000-0000-0000-00000000000b/photo.jpg');
select pg_temp.must_fail('déposer une photo dans le dossier d''un autre', $q$
  insert into storage.objects (bucket_id, name) values ('listing-photos', '00000000-0000-0000-0000-00000000000c/photo.jpg')$q$);

-- ---------- Export RGPD ----------
select pg_temp.check('export : 2 annonces et 1 message',
  (select jsonb_array_length(d -> 'listings') = 2 and jsonb_array_length(d -> 'messages') = 1 and d -> 'profile' ->> 'email' = 'vendeuse@test.fr'
   from public.export_my_data() d));
select pg_temp.as_user(null);
select pg_temp.must_fail('un visiteur ne peut pas exporter', $q$select public.export_my_data()$q$);

-- ---------- Annonce en commande : figée ----------
select pg_temp.as_service();
update public.listings set status = 'sold' where id = '10000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.must_fail('modifier une annonce vendue', $q$update public.listings set price = 10 where id = '10000000-0000-0000-0000-000000000001'$q$);
delete from public.listings where id = '10000000-0000-0000-0000-000000000001';
select pg_temp.check('une annonce vendue ne peut pas être supprimée', (select count(*) = 1 from public.listings where id = '10000000-0000-0000-0000-000000000001'));
update public.listings set status = 'withdrawn' where title = 'Boubou bazin';
select pg_temp.check('retirer son annonce', (select status = 'withdrawn' from public.listings where title = 'Boubou bazin'));

reset role;
\echo
\echo 'Tous les tests sont passés.'
