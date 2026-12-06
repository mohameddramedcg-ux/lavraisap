-- ============================================================
-- LAVRAISAP — schéma de la base de données (Supabase / Postgres)
-- ============================================================
-- Principe : le navigateur ne peut faire que ce que les règles ci-dessous
-- autorisent (Row Level Security). Tout ce qui touche à l'argent, à la
-- modération ou aux e-mails passe par les fonctions serveur
-- (supabase/functions), qui utilisent la clé « service_role ».

create extension if not exists pgcrypto;

-- ------------------------------------------------------------
-- Réglages de la plateforme (une seule ligne, modifiable dans Supabase)
-- ------------------------------------------------------------
create table public.app_settings (
  id                 int primary key default 1 check (id = 1),
  commission_percent numeric(5,2)  not null default 10   check (commission_percent between 0 and 50),
  commission_min     numeric(10,2) not null default 0.50 check (commission_min >= 0),
  boost_search_price numeric(10,2) not null default 2.99 check (boost_search_price > 0),
  boost_home_price   numeric(10,2) not null default 6.99 check (boost_home_price > 0),
  boost_days         int           not null default 7    check (boost_days between 1 and 60),
  auto_release_days  int           not null default 14   check (auto_release_days between 2 and 60),
  updated_at         timestamptz   not null default now()
);
insert into public.app_settings (id) values (1);

-- ------------------------------------------------------------
-- Profils
-- ------------------------------------------------------------
create table public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  display_name      text not null check (char_length(display_name) between 2 and 40),
  role              text not null default 'member' check (role in ('member', 'admin')),
  stripe_account_id text unique,
  payouts_enabled   boolean not null default false,
  created_at        timestamptz not null default now()
);

-- Création automatique du profil à l'inscription
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1), 'Membre'), 40)
  );
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- Vrai pour les fonctions serveur (clé service_role) et pour l'éditeur SQL de Supabase.
-- Les requêtes du site portent toujours un jeton (rôle anon ou authenticated) :
-- on lit ce jeton plutôt que current_user, qui vaut le propriétaire dans une
-- fonction « security definer ».
create function public.is_backend() returns boolean
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::json ->> 'role', '<aucun>')
         in ('service_role', '<aucun>');
$$;

-- Un membre ne peut changer que son nom affiché
create function public.guard_profile() returns trigger
language plpgsql as $$
begin
  if public.is_backend() then return new; end if;
  if new.id <> old.id or new.role <> old.role
     or new.stripe_account_id is distinct from old.stripe_account_id
     or new.payouts_enabled <> old.payouts_enabled
     or new.created_at <> old.created_at then
    raise exception 'Modification non autorisée' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger guard_profile before update on public.profiles
  for each row execute function public.guard_profile();

-- ------------------------------------------------------------
-- Annonces
-- ------------------------------------------------------------
create table public.listings (
  id                uuid primary key default gen_random_uuid(),
  seller_id         uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title             text not null check (char_length(title) between 5 and 80),
  category          text not null check (category in (
                      'Boubou', 'Pagne / Wax', 'Kente', 'Bogolan', 'Dashiki', 'Kaftan / Djellaba',
                      'Robe de soirée africaine', 'Tenue de soirée', 'Tenue de mariage traditionnelle',
                      'Ensemble homme', 'Tenue enfant', 'Accessoires (foulards, gele, sacs)')),
  size              text not null check (size in ('XS','S','M','L','XL','XXL','3XL','Taille unique','Enfant')),
  condition         text not null check (condition in ('Neuf avec étiquette','Neuf sans étiquette','Très bon état','Bon état','Satisfaisant')),
  description       text not null check (char_length(description) between 30 and 3000),
  initial_price     numeric(10,2) not null check (initial_price > 0 and initial_price <= 20000),
  price             numeric(10,2) not null check (price >= 1),
  shipping_price    numeric(10,2) not null default 0 check (shipping_price between 0 and 100),
  exchange          boolean not null default false,
  photos            text[] not null check (cardinality(photos) between 1 and 8),
  photo_min_side    int,           -- plus petit côté de la plus petite photo, en pixels (aide à la modération)
  status            text not null default 'pending' check (status in
                      ('pending', 'approved', 'changes', 'refused', 'reserved', 'sold', 'withdrawn')),
  reasons           text[] not null default '{}',
  moderator_comment text not null default '',
  boost_type        text not null default 'none' check (boost_type in ('none', 'search', 'home')),
  boost_until       timestamptz,
  reserved_until    timestamptz,
  published_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- Cahier des charges, section 2 : jamais plus de 80 % du prix d'achat initial
  constraint price_max_80 check (price <= round(initial_price * 0.80, 2))
);
create index listings_status_idx on public.listings (status, published_at desc);
create index listings_seller_idx on public.listings (seller_id);

create function public.guard_listing() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  if public.is_backend() then return new; end if;

  if tg_op = 'INSERT' then
    -- Section 1 : toute annonce attend une validation manuelle
    new.seller_id := auth.uid();
    new.status := 'pending';
    new.reasons := '{}';
    new.moderator_comment := '';
    new.boost_type := 'none';
    new.boost_until := null;
    new.reserved_until := null;
    new.published_at := null;
    new.created_at := now();
    return new;
  end if;

  -- Mise à jour par le vendeur
  if old.status in ('reserved', 'sold') then
    raise exception 'Cette annonce fait l''objet d''une commande et ne peut plus être modifiée' using errcode = '42501';
  end if;
  if new.seller_id <> old.seller_id or new.boost_type <> old.boost_type
     or new.boost_until is distinct from old.boost_until
     or new.reserved_until is distinct from old.reserved_until
     or new.published_at is distinct from old.published_at
     or new.created_at <> old.created_at
     or new.reasons <> old.reasons or new.moderator_comment <> old.moderator_comment then
    raise exception 'Modification non autorisée' using errcode = '42501';
  end if;

  if new.status = 'withdrawn' and old.status <> 'withdrawn' then
    return new;  -- le vendeur retire son annonce
  end if;

  -- Toute autre modification renvoie l'annonce en validation
  if row(new.title, new.category, new.size, new.condition, new.description, new.initial_price,
         new.price, new.shipping_price, new.exchange, new.photos)
     is distinct from
     row(old.title, old.category, old.size, old.condition, old.description, old.initial_price,
         old.price, old.shipping_price, old.exchange, old.photos)
     or (new.status = 'pending' and old.status <> 'pending') then
    new.status := 'pending';
    return new;
  end if;

  if new.status <> old.status then
    raise exception 'Changement de statut non autorisé' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger guard_listing before insert or update on public.listings
  for each row execute function public.guard_listing();

-- ------------------------------------------------------------
-- Mises en avant payantes (section 3)
-- ------------------------------------------------------------
create table public.boost_purchases (
  id                    uuid primary key default gen_random_uuid(),
  listing_id            uuid references public.listings (id) on delete set null,
  user_id               uuid references public.profiles (id) on delete set null,
  boost_type            text not null check (boost_type in ('search', 'home')),
  days                  int not null,
  amount                numeric(10,2) not null,
  status                text not null default 'awaiting_payment' check (status in
                          ('awaiting_payment', 'paid', 'active', 'refunded', 'cancelled')),
  stripe_session_id     text unique,
  stripe_payment_intent text,
  created_at            timestamptz not null default now(),
  paid_at               timestamptz,
  activated_at          timestamptz
);
create index boost_purchases_listing_idx on public.boost_purchases (listing_id);

-- ------------------------------------------------------------
-- Commandes (paiement sécurisé, reversement au vendeur à la réception)
-- ------------------------------------------------------------
create table public.orders (
  id                    uuid primary key default gen_random_uuid(),
  listing_id            uuid references public.listings (id) on delete set null,
  listing_title         text not null,
  buyer_id              uuid references public.profiles (id) on delete set null,
  seller_id             uuid references public.profiles (id) on delete set null,
  item_price            numeric(10,2) not null,
  shipping_price        numeric(10,2) not null,
  commission            numeric(10,2) not null,
  total                 numeric(10,2) not null,
  seller_amount         numeric(10,2) not null,
  status                text not null default 'awaiting_payment' check (status in
                          ('awaiting_payment', 'paid', 'shipped', 'completed', 'disputed', 'cancelled', 'refunded')),
  shipping_address      jsonb,
  carrier               text,
  tracking_number       text,
  dispute_reason        text,
  stripe_session_id     text unique,
  stripe_payment_intent text,
  stripe_charge_id      text,
  stripe_transfer_id    text,
  created_at            timestamptz not null default now(),
  paid_at               timestamptz,
  shipped_at            timestamptz,
  completed_at          timestamptz,
  constraint amounts_ok check (total = item_price + shipping_price and seller_amount = total - commission)
);
create index orders_buyer_idx on public.orders (buyer_id);
create index orders_seller_idx on public.orders (seller_id);
create index orders_status_idx on public.orders (status);

-- ------------------------------------------------------------
-- Messagerie (questions, propositions d'échange)
-- ------------------------------------------------------------
create table public.conversations (
  id         uuid primary key default gen_random_uuid(),
  listing_id uuid references public.listings (id) on delete set null,
  buyer_id   uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  seller_id  uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  unique (listing_id, buyer_id)
);

create function public.guard_conversation() returns trigger
language plpgsql security definer set search_path = public as $$
declare l public.listings;
begin
  if public.is_backend() then return new; end if;
  select * into l from public.listings where id = new.listing_id;
  if l.id is null or l.status <> 'approved' then
    raise exception 'Annonce indisponible' using errcode = '42501';
  end if;
  if l.seller_id = auth.uid() then
    raise exception 'Vous ne pouvez pas vous écrire à vous-même' using errcode = '42501';
  end if;
  new.buyer_id := auth.uid();
  new.seller_id := l.seller_id;
  new.created_at := now();
  new.last_message_at := now();
  return new;
end $$;

create trigger guard_conversation before insert on public.conversations
  for each row execute function public.guard_conversation();

create table public.messages (
  id                 uuid primary key default gen_random_uuid(),
  conversation_id    uuid not null references public.conversations (id) on delete cascade,
  sender_id          uuid default auth.uid() references public.profiles (id) on delete set null,
  body               text not null check (char_length(body) between 1 and 2000),
  offered_listing_id uuid references public.listings (id) on delete set null,
  created_at         timestamptz not null default now(),
  read_at            timestamptz
);
create index messages_conv_idx on public.messages (conversation_id, created_at);

create function public.guard_message() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_backend() then return new; end if;
  if tg_op = 'UPDATE' then
    -- seul le destinataire peut marquer un message comme lu, rien d'autre
    if new.body <> old.body or new.sender_id is distinct from old.sender_id
       or new.conversation_id <> old.conversation_id or new.created_at <> old.created_at
       or new.offered_listing_id is distinct from old.offered_listing_id
       or old.sender_id = auth.uid() then
      raise exception 'Modification non autorisée' using errcode = '42501';
    end if;
    return new;
  end if;
  new.sender_id := auth.uid();
  new.created_at := now();
  new.read_at := null;
  if new.offered_listing_id is not null and not exists (
       select 1 from public.listings where id = new.offered_listing_id and seller_id = auth.uid() and status = 'approved') then
    raise exception 'Article proposé en échange invalide' using errcode = '42501';
  end if;
  update public.conversations set last_message_at = now() where id = new.conversation_id;
  return new;
end $$;

create trigger guard_message before insert or update on public.messages
  for each row execute function public.guard_message();

-- ------------------------------------------------------------
-- Signalements (obligation des places de marché : DSA)
-- ------------------------------------------------------------
create table public.reports (
  id          uuid primary key default gen_random_uuid(),
  listing_id  uuid references public.listings (id) on delete cascade,
  reporter_id uuid default auth.uid() references public.profiles (id) on delete set null,
  reason      text not null check (char_length(reason) between 5 and 1000),
  status      text not null default 'open' check (status in ('open', 'closed')),
  created_at  timestamptz not null default now()
);

create function public.guard_report() returns trigger
language plpgsql as $$
begin
  if public.is_backend() or public.is_admin() then return new; end if;
  new.reporter_id := auth.uid();
  new.status := 'open';
  new.created_at := now();
  return new;
end $$;
create trigger guard_report before insert on public.reports
  for each row execute function public.guard_report();

-- ------------------------------------------------------------
-- Journal de modération
-- ------------------------------------------------------------
create table public.moderation_log (
  id         bigint generated always as identity primary key,
  listing_id uuid references public.listings (id) on delete set null,
  admin_id   uuid references public.profiles (id) on delete set null,
  decision   text not null,
  reasons    text[] not null default '{}',
  comment    text not null default '',
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------
-- Vue du catalogue : annonce + vendeur + indicateurs calculés
-- ------------------------------------------------------------
create view public.listing_cards with (security_invoker = true) as
select l.*,
       p.display_name    as seller_name,
       p.payouts_enabled as seller_can_receive,
       coalesce(l.boost_until > now(), false)                          as is_boosted,
       coalesce(l.boost_until > now() and l.boost_type = 'home', false) as is_home,
       round(l.price / l.initial_price, 4)                              as price_ratio
from public.listings l
join public.profiles p on p.id = l.seller_id;

-- ------------------------------------------------------------
-- Règles d'accès (Row Level Security)
-- ------------------------------------------------------------
alter table public.app_settings    enable row level security;
alter table public.profiles        enable row level security;
alter table public.listings        enable row level security;
alter table public.boost_purchases enable row level security;
alter table public.orders          enable row level security;
alter table public.conversations   enable row level security;
alter table public.messages        enable row level security;
alter table public.reports         enable row level security;
alter table public.moderation_log  enable row level security;

create policy "réglages lisibles par tous" on public.app_settings for select using (true);

-- Seules certaines colonnes des profils sont visibles des autres
revoke all on public.profiles from anon, authenticated;
grant select (id, display_name, payouts_enabled, created_at) on public.profiles to anon, authenticated;
grant update (display_name) on public.profiles to authenticated;
create policy "profils visibles" on public.profiles for select using (true);
create policy "modifier son profil" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy "annonces visibles" on public.listings for select using (
  status = 'approved'
  or seller_id = auth.uid()
  or public.is_admin()
  or exists (select 1 from public.orders o where o.listing_id = listings.id and o.buyer_id = auth.uid())
);
create policy "déposer une annonce" on public.listings for insert to authenticated with check (seller_id = auth.uid());
create policy "modifier son annonce" on public.listings for update to authenticated using (seller_id = auth.uid()) with check (seller_id = auth.uid());
create policy "supprimer son annonce" on public.listings for delete to authenticated using (
  seller_id = auth.uid() and status not in ('reserved', 'sold')
  and not exists (select 1 from public.orders o where o.listing_id = listings.id)
);

create policy "voir ses mises en avant" on public.boost_purchases for select using (user_id = auth.uid() or public.is_admin());

create policy "voir ses commandes" on public.orders for select using (
  buyer_id = auth.uid() or seller_id = auth.uid() or public.is_admin()
);

create policy "voir ses conversations" on public.conversations for select using (
  buyer_id = auth.uid() or seller_id = auth.uid() or public.is_admin()
);
create policy "ouvrir une conversation" on public.conversations for insert to authenticated with check (buyer_id = auth.uid());

create policy "voir ses messages" on public.messages for select using (
  exists (select 1 from public.conversations c where c.id = conversation_id
          and (c.buyer_id = auth.uid() or c.seller_id = auth.uid() or public.is_admin()))
);
create policy "écrire un message" on public.messages for insert to authenticated with check (
  sender_id = auth.uid() and exists (select 1 from public.conversations c where c.id = conversation_id
          and (c.buyer_id = auth.uid() or c.seller_id = auth.uid()))
);
create policy "marquer comme lu" on public.messages for update to authenticated using (
  exists (select 1 from public.conversations c where c.id = conversation_id
          and (c.buyer_id = auth.uid() or c.seller_id = auth.uid()))
);

create policy "signaler" on public.reports for insert to authenticated with check (reporter_id = auth.uid());
create policy "voir les signalements" on public.reports for select using (public.is_admin() or reporter_id = auth.uid());
create policy "traiter les signalements" on public.reports for update using (public.is_admin());

create policy "voir le journal" on public.moderation_log for select using (public.is_admin());

grant select on public.listing_cards to anon, authenticated;

-- ------------------------------------------------------------
-- Fonctions appelables depuis le site
-- ------------------------------------------------------------
-- Son propre profil complet
create function public.my_profile() returns table (
  id uuid, display_name text, role text, payouts_enabled boolean, has_stripe_account boolean, email text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, p.role, p.payouts_enabled, p.stripe_account_id is not null,
         (select u.email from auth.users u where u.id = p.id)::text, p.created_at
  from public.profiles p where p.id = auth.uid();
$$;

-- RGPD : export de toutes ses données (droit d'accès et de portabilité)
create function public.export_my_data() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'export_date', now(),
    'profile', (select to_jsonb(x) from public.my_profile() x),
    'listings', coalesce((select jsonb_agg(to_jsonb(l) - 'moderator_comment') from public.listings l where l.seller_id = auth.uid()), '[]'),
    'orders', coalesce((select jsonb_agg(to_jsonb(o) - 'stripe_session_id' - 'stripe_payment_intent' - 'stripe_charge_id' - 'stripe_transfer_id')
                         from public.orders o where o.buyer_id = auth.uid() or o.seller_id = auth.uid()), '[]'),
    'boost_purchases', coalesce((select jsonb_agg(to_jsonb(b) - 'stripe_session_id' - 'stripe_payment_intent')
                         from public.boost_purchases b where b.user_id = auth.uid()), '[]'),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('conversation', m.conversation_id, 'sent_by_me', m.sender_id = auth.uid(),
                                                              'body', m.body, 'created_at', m.created_at) order by m.created_at)
                         from public.messages m join public.conversations c on c.id = m.conversation_id
                         where c.buyer_id = auth.uid() or c.seller_id = auth.uid()), '[]'),
    'reports', coalesce((select jsonb_agg(to_jsonb(r)) from public.reports r where r.reporter_id = auth.uid()), '[]')
  );
$$;

-- Nombre de messages non lus
create function public.unread_count() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.messages m join public.conversations c on c.id = m.conversation_id
  where (c.buyer_id = auth.uid() or c.seller_id = auth.uid()) and m.sender_id <> auth.uid() and m.read_at is null;
$$;

revoke execute on function public.my_profile(), public.export_my_data(), public.unread_count() from public, anon;
grant execute on function public.my_profile(), public.export_my_data(), public.unread_count() to authenticated;

-- ------------------------------------------------------------
-- Stockage des photos
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('listing-photos', 'listing-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "envoyer ses photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'listing-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "supprimer ses photos" on storage.objects for delete to authenticated
  using (bucket_id = 'listing-photos' and (storage.foldername(name))[1] = auth.uid()::text);
