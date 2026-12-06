-- Droits d'accès explicites aux tables.
-- Les projets Supabase récents ne donnent plus automatiquement aux rôles « anon » et « authenticated »
-- l'accès aux nouvelles tables. Sans ces droits, toute écriture échoue (« permission denied »).
-- La sécurité reste assurée par les règles RLS et les déclencheurs de la première migration.
-- Ce script peut être exécuté plusieurs fois sans risque.

grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant execute on all functions in schema public to anon, authenticated, service_role;

-- On rétablit les restrictions de la première migration.
revoke all on public.profiles from anon, authenticated;
grant select (id, display_name, payouts_enabled, created_at) on public.profiles to anon, authenticated;
grant update (display_name) on public.profiles to authenticated;

revoke execute on function public.my_profile(), public.export_my_data(), public.unread_count() from public, anon;
grant execute on function public.my_profile(), public.export_my_data(), public.unread_count() to authenticated;
