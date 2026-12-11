-- 112 · Custos do ciclo e receita prevista do Financeiro anual (10/12/2026)
--
-- 1. public.finance_costs: custos fixos mensais (quadras, serviços…) e compras únicas (bolas, redes…) de cada ciclo,
--    cadastrados em Finanças → Custos. A folha dos técnicos NÃO entra aqui: vem da Folha (v2_coach_items / v2_coach_payouts).
-- 2. public.finance_year_plan(p_year): receita prevista de cada mês do ciclo. Regra decidida em 10/12/2026: conta só
--      * rematrículas concluídas do ciclo (inclui a matrícula do zero concluída), com o plano escolhido (reenroll_offers.fee_cents)
--        e os dias de treino escolhidos (train_days; senão os dias do plano);
--      * matrículas pelo chat já pagas cujo primeiro treino é no ciclo: a 1ª mensalidade é a proporcional paga (first_cents),
--        as seguintes a mensalidade do plano (quote.monthlyCents).
--    Meses parciais (início e fim do ciclo de cada equipe, team_cycles / seasons) são proporcionais aos treinos, como na cobrança.
--    Também devolve quantos atletas ativos ainda não concluíram (fora da previsão) e quanto somariam por mês.
-- Só leitura de dados existentes; não cria cobrança nem altera mensalidade.
begin;

create table if not exists public.finance_costs (
  id uuid primary key default gen_random_uuid(),
  season smallint not null references public.seasons(year),
  kind text not null check (kind in ('monthly', 'once')),
  category text not null default 'outro' check (category in ('quadra', 'material', 'infra', 'servico', 'taxa', 'outro')),
  description text not null check (length(btrim(description)) between 1 and 160),
  amount_cents integer not null check (amount_cents > 0),
  from_month date,             -- custo mensal: primeiro mês (dia 1)
  to_month date,               -- custo mensal: último mês (dia 1)
  month date,                  -- compra única: mês da compra (dia 1)
  scope text,                  -- núcleo (opcional); vazio = toda a Apollo
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint finance_costs_when check (
    (kind = 'monthly' and from_month is not null and to_month is not null and from_month <= to_month and month is null
      and extract(day from from_month) = 1 and extract(day from to_month) = 1)
    or (kind = 'once' and month is not null and extract(day from month) = 1 and from_month is null and to_month is null))
);
comment on table public.finance_costs is 'Custos do ciclo (Finanças → Custos): fixos mensais e compras únicas. A folha dos técnicos vem da Folha, não daqui.';
create index if not exists finance_costs_season on public.finance_costs (season);

alter table public.finance_costs enable row level security;
revoke all on public.finance_costs from anon, authenticated;
grant select, insert, update, delete on public.finance_costs to authenticated;
drop policy if exists finance_costs_read on public.finance_costs;
create policy finance_costs_read on public.finance_costs for select to authenticated using (private.v2_can('finance', 'view'));
drop policy if exists finance_costs_write on public.finance_costs;
create policy finance_costs_write on public.finance_costs for all to authenticated
  using (private.v2_can('finance', 'edit')) with check (private.v2_can('finance', 'edit'));

create or replace function private.finance_costs_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists finance_costs_touch on public.finance_costs;
create trigger finance_costs_touch before update on public.finance_costs for each row execute function private.finance_costs_touch();

-- Receita prevista do ciclo, mês a mês
create or replace function public.finance_year_plan(p_year int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_from date; v_until date; v_out jsonb;
begin
  if not (public.finance_has_access() or coalesce(private.reenroll_staff_role(), '') in ('admin', 'finance')) then
    raise exception 'Esta conta não tem acesso ao financeiro.' using errcode = '42501';
  end if;
  select s.trainings_from, s.trainings_until into v_from, v_until from public.seasons s where s.year = p_year;
  v_from := coalesce(v_from, make_date(p_year, 1, 1)); v_until := coalesce(v_until, make_date(p_year, 12, 31));

  with committed as (
    -- rematrículas concluídas (e matrículas do zero concluídas)
    select r.athlete_id, o.team_id, o.fee_cents as fee,
           case when cardinality(r.train_days) > 0 then array(select private.wd_num(x)::int from unnest(r.train_days) x where private.wd_num(x) is not null)
                else o.weekdays::int[] end as dows,  -- train_days guarda 'seg', 'sab'…
           null::date as start_on, null::int as first_cents, 'rematricula' as src
    from public.reenrollments r join public.reenroll_offers o on o.key = r.offer_key
    where r.season = p_year and r.status = 'concluida' and o.fee_cents > 0
    union all
    -- matrículas pelo chat já pagas, com o primeiro treino no ciclo
    select e.athlete_id, e.team_id, nullif(e.quote->>'monthlyCents', '')::int,
           array(select jsonb_array_elements_text(coalesce(e.form->'weekdays', '[]'::jsonb))::int),
           e.start_date, e.first_cents, 'matricula'
    from public.enrollments e
    where e.status = 'paid' and e.start_date between make_date(p_year, 1, 1) and make_date(p_year, 12, 31)
      and not exists (select 1 from public.reenrollments r where r.athlete_id = e.athlete_id and r.season = p_year and r.status = 'concluida')
  ), spans as (
    select c.*, greatest(coalesce(tc.starts_on, v_from), coalesce(c.start_on, v_from)) as d0, coalesce(tc.ends_on, v_until) as d1
    from committed c left join public.team_cycles tc on tc.team_id = c.team_id and tc.season = p_year
    where c.fee > 0 and cardinality(c.dows) > 0
  ), months as (
    select generate_series(make_date(p_year, 1, 1), make_date(p_year, 12, 1), interval '1 month')::date as m
  ), per as (
    select s.athlete_id, s.src, s.start_on, s.first_cents, s.fee, mo.m,
      (select count(*) from generate_series(mo.m, (mo.m + interval '1 month - 1 day')::date, interval '1 day') d
        where extract(dow from d)::int = any (s.dows)) as total,
      (select count(*) from generate_series(greatest(mo.m, s.d0), least((mo.m + interval '1 month - 1 day')::date, s.d1), interval '1 day') d
        where extract(dow from d)::int = any (s.dows)) as held
    from spans s cross join months mo
  ), val as (
    select m, athlete_id,
      case when src = 'matricula' and date_trunc('month', start_on)::date = m and first_cents is not null then first_cents
           when total = 0 or held = 0 then 0
           else round(fee::numeric * held / total)::int end as cents
    from per
  )
  select jsonb_build_object(
    'year', p_year,
    'months', (select jsonb_agg(jsonb_build_object('month', to_char(mo.m, 'YYYY-MM'),
        'expected_cents', coalesce((select sum(v.cents) from val v where v.m = mo.m), 0),
        'paying', coalesce((select count(distinct v.athlete_id) from val v where v.m = mo.m and v.cents > 0), 0)) order by mo.m) from months mo),
    'committed', (select count(distinct athlete_id) from committed),
    -- ativos ainda fora da previsão: sem rematrícula concluída e sem matrícula paga para o ciclo
    'pending', (select jsonb_build_object('athletes', count(*), 'monthly_cents', coalesce(sum(f.fee), 0))
      from public.athletes a
      left join lateral (select min(o.fee_cents) as fee from public.reenroll_offers o
        where o.season = p_year and o.is_active and o.team_id = coalesce(
          (select r.team_2027_id from public.reenrollments r where r.athlete_id = a.id and r.season = p_year limit 1), a.team_id)) f on true
      where a.is_active and not exists (select 1 from committed c where c.athlete_id = a.id))
  ) into v_out;
  return v_out;
end $$;
revoke all on function public.finance_year_plan(int) from public, anon;
grant execute on function public.finance_year_plan(int) to authenticated;

commit;
