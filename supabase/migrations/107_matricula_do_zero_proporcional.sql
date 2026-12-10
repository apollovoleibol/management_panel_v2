-- 107 · Matrícula do zero com a primeira mensalidade proporcional (10/12/2026)
--
-- Decisão do usuário (10/12/2026): a matrícula do zero segue a mesma regra da matrícula pelo chat. A primeira mensalidade
-- não é mais janeiro inteiro: é proporcional aos treinos que o(a) atleta fará no mês do primeiro treino da equipe,
-- sobre os treinos de um mês completo da grade (menos os cancelados). Os treinos do recesso entre ciclos não são cobrados.
--   valor = mensalidade × treinos no ciclo, a partir do primeiro treino ÷ (treinos da grade no mês − cancelados)
-- Ex.: turma de sábado, ciclo da equipe a partir de 16/01/2027: janeiro tem 5 sábados e o atleta faz 3, então paga 3/5.
--   * private.team_cycle_bounds(equipe, ciclo): primeiro e último treino (team_cycles, migração 106; vazio = seasons).
--   * private.reenroll_new_quote(r): a conta, com os dias escolhidos (train_days) nas turmas com escolha de dias.
--   * private.reenroll_amount(r): na matrícula do zero, o valor da conta acima (antes: a mensalidade inteira).
--   * reenroll_pay_context devolve também a conta (new_quote), para a tela explicar o valor.
--   * reenroll_finish_core: a entrada (joined_at) é o primeiro treino do(a) atleta na turma (antes: o início geral do ciclo).
-- O pagamento continua por Pix na própria matrícula (é ele que confirma a matrícula). Janeiro não é cobrado de novo
-- (billing-reenroll: na matrícula do zero a cobrança de janeiro fica de fora).
begin;

create or replace function private.team_cycle_bounds(p_team uuid, p_season smallint)
returns table (starts_on date, ends_on date) language sql stable security definer set search_path = '' as $$
  select coalesce(c.starts_on, s.trainings_from), coalesce(c.ends_on, s.trainings_until)
    from (select 1) x
    left join public.seasons s on s.year = p_season
    left join public.team_cycles c on c.team_id = p_team and c.season = p_season $$;
revoke all on function private.team_cycle_bounds(uuid, smallint) from public, anon, authenticated;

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

create or replace function private.reenroll_amount(r public.reenrollments) returns integer
language sql stable security definer set search_path = '' as $$
  select case when coalesce(r.is_new, false)
    then (private.reenroll_new_quote(r) ->> 'cents')::integer
    else private.reenroll_fee_cents() end $$;

do $$
declare v_def text; v_new text;
begin
  select pg_get_functiondef('public.reenroll_pay_context(text,uuid)'::regprocedure) into v_def;
  v_new := replace(v_def, '''is_new'', coalesce(r.is_new, false),',
    '''is_new'', coalesce(r.is_new, false), ''new_quote'', case when coalesce(r.is_new, false) then private.reenroll_new_quote(r) end,');
  if v_new = v_def then raise exception '107 reenroll_pay_context: is_new não encontrado'; end if;
  execute v_new;

  select pg_get_functiondef('private.reenroll_finish_core(uuid)'::regprocedure) into v_def;
  v_new := replace(v_def, 'joined_at = coalesce((select s.trainings_from from public.seasons s where s.year = r.season), joined_at)',
    'joined_at = coalesce((private.reenroll_new_quote(r) ->> ''start'')::date, (select s.trainings_from from public.seasons s where s.year = r.season), joined_at)');
  if v_new = v_def then raise exception '107 reenroll_finish_core: joined_at não encontrado'; end if;
  execute v_new;
end $$;

commit;
