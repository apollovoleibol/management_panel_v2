-- 113 · Receita prevista: matrículas pagas desde dezembro contam no ciclo seguinte (10/12/2026)
--
-- Decisão de 10/12/2026: quem se matricula a partir de 1º/12 não treina mais no ano que acaba e entra direto no ciclo
-- seguinte; o que pagou na matrícula é o primeiro mês de treino do ciclo (o mês em que a equipe começa). Antes (112) só
-- contavam matrículas com o primeiro treino dentro do ciclo. Só troca public.finance_year_plan; nada de cobrança muda.
begin;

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
    -- matrículas pelo chat já pagas para o ciclo: desde 1º/12 do ano anterior não há treino no ano que acaba, a matrícula entra direto no ciclo
    select e.athlete_id, e.team_id, nullif(e.quote->>'monthlyCents', '')::int,
           array(select jsonb_array_elements_text(coalesce(e.form->'weekdays', '[]'::jsonb))::int),
           e.start_date, e.first_cents, 'matricula'
    from public.enrollments e
    where e.status = 'paid' and e.start_date between make_date(p_year - 1, 12, 1) and make_date(p_year, 12, 31)
      and not exists (select 1 from public.reenrollments r where r.athlete_id = e.athlete_id and r.season = p_year and r.status = 'concluida')
  ), spans as (
    select c.*, greatest(coalesce(tc.starts_on, v_from), coalesce(c.start_on, v_from)) as d0, coalesce(tc.ends_on, v_until) as d1
    from committed c left join public.team_cycles tc on tc.team_id = c.team_id and tc.season = p_year
    where c.fee > 0 and cardinality(c.dows) > 0
  ), months as (
    select generate_series(make_date(p_year, 1, 1), make_date(p_year, 12, 1), interval '1 month')::date as m
  ), per as (
    select s.athlete_id, s.src, s.d0, s.first_cents, s.fee, mo.m,
      (select count(*) from generate_series(mo.m, (mo.m + interval '1 month - 1 day')::date, interval '1 day') d
        where extract(dow from d)::int = any (s.dows)) as total,
      (select count(*) from generate_series(greatest(mo.m, s.d0), least((mo.m + interval '1 month - 1 day')::date, s.d1), interval '1 day') d
        where extract(dow from d)::int = any (s.dows)) as held
    from spans s cross join months mo
  ), val as (
    select m, athlete_id,
      case when src = 'matricula' and date_trunc('month', d0)::date = m and first_cents is not null then first_cents  -- o que pagou na matrícula é o 1º mês de treino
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
