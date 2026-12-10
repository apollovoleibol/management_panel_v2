-- Desfaz a 107: a matrícula do zero volta a cobrar a mensalidade inteira de janeiro.
begin;
create or replace function private.reenroll_amount(r public.reenrollments) returns integer
language sql stable security definer set search_path = '' as $$
  select case when coalesce(r.is_new, false)
    then (select o.fee_cents from public.reenroll_offers o where o.key = r.offer_key)
    else private.reenroll_fee_cents() end $$;
do $$
declare v_def text; v_new text;
begin
  select pg_get_functiondef('public.reenroll_pay_context(text,uuid)'::regprocedure) into v_def;
  v_new := replace(v_def, ' ''new_quote'', case when coalesce(r.is_new, false) then private.reenroll_new_quote(r) end,', '');
  execute v_new;
  select pg_get_functiondef('private.reenroll_finish_core(uuid)'::regprocedure) into v_def;
  v_new := replace(v_def, 'coalesce((private.reenroll_new_quote(r) ->> ''start'')::date, (select s.trainings_from', 'coalesce((select s.trainings_from');
  execute v_new;
end $$;
drop function if exists private.reenroll_new_quote(public.reenrollments);
drop function if exists private.team_cycle_bounds(uuid, smallint);
commit;
