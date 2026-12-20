-- Desfaz a 135: volta private.reenroll_new_quote ao texto da 107 (conta sempre no mês da volta da equipe).
begin;
create or replace function private.reenroll_new_quote(r public.reenrollments)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  o public.reenroll_offers; v_days int[]; v_from date; v_until date; v_month date;
  v_planned int; v_held int; v_in int; v_first date;
begin
  select * into o from public.reenroll_offers where key = r.offer_key;
  if not found or o.fee_cents is null then return null; end if;
  -- Dias de treino: os escolhidos (turmas com escolha de dias) ou todos os da turma
  if o.day_pick is not null and r.train_days is not null and cardinality(r.train_days) > 0 then
    select array_agg(o.weekdays[i]) into v_days from generate_subscripts(o.day_options, 1) i where o.day_options[i] = any (r.train_days);
  else v_days := o.weekdays; end if;
  if v_days is null or cardinality(v_days) = 0 then return jsonb_build_object('cents', o.fee_cents, 'full', true); end if;
  select b.starts_on, b.ends_on into v_from, v_until from private.team_cycle_bounds(o.team_id, r.season) b;
  v_month := date_trunc('month', coalesce(v_from, make_date(r.season, 1, 1)))::date;
  with grid as (
    select d::date as d from generate_series(v_month, (v_month + interval '1 month' - interval '1 day')::date, interval '1 day') d
     where extract(dow from d)::int = any (v_days)),
  held as (
    select g.d from grid g where not exists (select 1 from public.v2_training_cancellations c where c.team_id = o.team_id and c.training_date = g.d))
  select (select count(*) from grid), (select count(*) from held),
         (select count(*) from held h where (v_from is null or h.d >= v_from) and (v_until is null or h.d <= v_until)),
         (select min(h.d) from held h where (v_from is null or h.d >= v_from) and (v_until is null or h.d <= v_until))
    into v_planned, v_held, v_in, v_first;
  if v_held = 0 or v_in = 0 then return jsonb_build_object('cents', o.fee_cents, 'full', true, 'monthly_cents', o.fee_cents); end if;
  return jsonb_build_object('cents', round(o.fee_cents::numeric * v_in / v_held)::int, 'monthly_cents', o.fee_cents,
    'month', to_char(v_month, 'YYYY-MM'), 'start', v_first, 'planned', v_planned, 'cancelled', v_planned - v_held,
    'held', v_held, 'remaining', v_in, 'recess', v_held - v_in, 'full', v_in = v_held);
end $$;
revoke all on function private.reenroll_new_quote(public.reenrollments) from public, anon, authenticated;
commit;
