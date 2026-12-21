-- Desfaz a 136.
drop trigger if exists teams_plans_guard on public.teams;
drop function if exists private.teams_plans_guard();
drop policy if exists athletes_customer_delete on public.athletes;
create policy athletes_customer_delete on public.athletes for delete to authenticated using (private.v2_is_legacy_customer());
