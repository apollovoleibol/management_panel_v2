-- 135 · Matrícula do zero: a 1ª mensalidade proporcional é a do mês em que o(a) atleta ENTRA, em qualquer mês (20/12/2026)
--
-- Regra do usuário: para quem foi aprovado no agendamento, a primeira cobrança é sempre proporcional, independente do mês.
-- Problema da 107: private.reenroll_new_quote calculava sempre sobre o mês da volta da equipe (ex.: janeiro, a partir de 16/01).
-- Quem se matriculasse em abril pagava a proporção de janeiro (ex.: 3/5 da mensalidade) e ficava com entrada em 16/01.
--
-- Agora o início é o primeiro treino a partir de HOJE (fuso de Brasília), ou a volta da equipe, se ela ainda não voltou:
--   valor = mensalidade × treinos do(a) atleta no mês, a partir do início ÷ (treinos da grade no mês − cancelados)
-- Se não sobrar treino no mês corrente (ex.: matrícula depois do último treino do mês), a conta passa para o mês seguinte,
-- que normalmente sai integral. Em janeiro/2027, antes da volta, nada muda (início = volta da equipe).
-- A entrada (joined_at, em reenroll_finish_core) e o início da recorrência (billing-reenroll: mês seguinte à entrada)
-- já usam o 'start' desta conta, então passam a acompanhar o mês certo sem outra mudança.
begin;

create or replace function private.reenroll_new_quote(r public.reenrollments)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  o public.reenroll_offers; v_days int[]; v_from date; v_until date; v_month date; v_start date; v_today date;
  v_planned int; v_held int; v_in int; v_first date; v_recess int; v_try int := 0;
begin
  select * into o from public.reenroll_offers where key = r.offer_key;
  if not found or o.fee_cents is null then return null; end if;
  -- Dias de treino: os escolhidos (turmas com escolha de dias) ou todos os da turma
  if o.day_pick is not null and r.train_days is not null and cardinality(r.train_days) > 0 then
    select array_agg(o.weekdays[i]) into v_days from generate_subscripts(o.day_options, 1) i where o.day_options[i] = any (r.train_days);
  else v_days := o.weekdays; end if;
  if v_days is null or cardinality(v_days) = 0 then return jsonb_build_object('cents', o.fee_cents, 'full', true); end if;
  select b.starts_on, b.ends_on into v_from, v_until from private.team_cycle_bounds(o.team_id, r.season) b;
  v_today := (now() at time zone 'America/Sao_Paulo')::date;
  -- Início: hoje, mas nunca antes da volta da equipe (nem antes do ano do ciclo)
  v_start := greatest(coalesce(v_from, make_date(r.season, 1, 1)), v_today);
  loop
    v_month := date_trunc('month', v_start)::date;
    with grid as (
      select d::date as d from generate_series(v_month, (v_month + interval '1 month' - interval '1 day')::date, interval '1 day') d
       where extract(dow from d)::int = any (v_days)),
    held as (
      select g.d from grid g where not exists (select 1 from public.v2_training_cancellations c where c.team_id = o.team_id and c.training_date = g.d))
    select (select count(*) from grid), (select count(*) from held),
           (select count(*) from held h where h.d >= v_start and (v_until is null or h.d <= v_until)),
           (select min(h.d) from held h where h.d >= v_start and (v_until is null or h.d <= v_until)),
           (select count(*) from held h where (v_from is not null and h.d < v_from) or (v_until is not null and h.d > v_until))
      into v_planned, v_held, v_in, v_first, v_recess;
    -- Sem treino restante neste mês: tenta o mês seguinte (uma vez), se ainda estiver dentro do ciclo
    exit when v_in > 0 or v_try >= 1 or (v_until is not null and (v_month + interval '1 month')::date > v_until);
    v_try := v_try + 1;
    v_start := (v_month + interval '1 month')::date;
  end loop;
  if v_held = 0 or v_in = 0 then return jsonb_build_object('cents', o.fee_cents, 'full', true, 'monthly_cents', o.fee_cents,
    'month', to_char(v_month, 'YYYY-MM')); end if;
  return jsonb_build_object('cents', round(o.fee_cents::numeric * v_in / v_held)::int, 'monthly_cents', o.fee_cents,
    'month', to_char(v_month, 'YYYY-MM'), 'start', v_first, 'planned', v_planned, 'cancelled', v_planned - v_held,
    'held', v_held, 'remaining', v_in, 'recess', v_recess, 'past', v_held - v_in - v_recess, 'full', v_in = v_held);
end $$;
revoke all on function private.reenroll_new_quote(public.reenrollments) from public, anon, authenticated;

commit;
