-- 129 · Virada antecipada para o ciclo 2027 e recesso sem treinos, chamadas nem tarefas
--
-- Pedido do usuário em 17/12/2026: os treinos de 2026 acabaram; o Manager App e o Huddle passam a mostrar só o ciclo 2027.
-- Nada de 2026 é apagado: os dados continuam no banco e no arquivo do ciclo 2026 (menu do ciclo, só administração).
-- Até 15/01/2027 é recesso: sem treinos, chamadas nem tarefas. Cada equipe volta na data de Ciclos de treino (team_cycles);
-- sem data própria vale a geral de 2027 (16/01/2027).
--
--   1. seasons.opens_on: dia em que o ciclo passa a ser o ciclo em andamento. private.current_season_year() devolve o
--      maior entre o ano de Brasília e o último ciclo já aberto. O ciclo 2027 abre em 17/12/2026.
--      Efeitos (previstos na 064/067/068): season_info entrega 2027 a todos; o gatilho teams_grade_sync passa a proteger
--      a grade de 2027; season_rollover(2027, true) deixa de exigir p_force. A virada da grade e das equipes (068) NÃO roda aqui.
--   2. Fim dos treinos de 2026 em 16/12/2026 (antes 12/12): os treinos de 14 a 16/12 já registrados continuam valendo.
--   3. private.team_grade e private.portal_team_slots não devolvem treino fora do período de treinos da equipe
--      (team_cycle_bounds). Com isso a agenda do Manager, a chamada pendente (call-reminder), a folha, a bonificação e o
--      aviso "Amanhã tem treino" ficam vazios no recesso. Treino extra lançado à mão (v2_training_changes 'extra') continua.
--   4. As tarefas ainda abertas (8 "Chamada pendente", de 21/11 a 16/12) ficam canceladas (status 'cancelled'), não concluídas.
begin;

-- 1. Ciclo em andamento antes de 01/01
alter table public.seasons add column if not exists opens_on date;
comment on column public.seasons.opens_on is 'Dia (Brasília) em que o ciclo passa a ser o ciclo em andamento nos apps. Vazio = 01/01 do ano.';
update public.seasons set opens_on = date '2026-12-17' where year = 2027 and opens_on is null;

create or replace function private.current_season_year() returns smallint
language sql stable set search_path = '' as $$
  select greatest(
    extract(year from (now() at time zone 'America/Sao_Paulo'))::smallint,
    coalesce((select max(s.year) from public.seasons s where s.opens_on <= (now() at time zone 'America/Sao_Paulo')::date), 0)::smallint) $$;
revoke all on function private.current_season_year() from public, anon;
grant execute on function private.current_season_year() to authenticated;

-- 2. Últimos treinos de 2026
update public.seasons set trainings_until = date '2026-12-16' where year = 2026;

-- 3. Fora do período de treinos da equipe, a grade é vazia
create or replace function private.team_grade(p_team uuid, p_date date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from private.team_cycle_bounds(p_team, extract(year from p_date)::smallint) b
                            where (b.starts_on is not null and p_date < b.starts_on) or (b.ends_on is not null and p_date > b.ends_on))
    then '[]'::jsonb
    else coalesce(
      (select case when s.active then s.schedule else '[]'::jsonb end
         from public.team_season_schedules s
        where s.team_id = p_team and s.season = extract(year from p_date)::smallint),
      (select case when jsonb_typeof(t.training_schedule) = 'array' then t.training_schedule else '[]'::jsonb end
         from public.teams t where t.id = p_team),
      '[]'::jsonb) end $$;

create or replace function private.portal_team_slots(p_team uuid, p_day date)
 returns table(start_time text, end_time text)
 language plpgsql stable security definer set search_path = '' as $$
declare v_grade jsonb; v_active boolean; v_found boolean; ch record;
begin
  if exists (select 1 from public.v2_training_cancellations where team_id = p_team and training_date = p_day) then return; end if;
  -- Recesso: fora do período de treinos da equipe não há treino (nem aviso de véspera)
  if exists (select 1 from private.team_cycle_bounds(p_team, extract(year from p_day)::smallint) b
              where (b.starts_on is not null and p_day < b.starts_on) or (b.ends_on is not null and p_day > b.ends_on)) then
    return query select to_char(x.start_time, 'HH24:MI'), to_char(x.end_time, 'HH24:MI')
      from public.v2_training_changes x where x.team_id = p_team and x.training_date = p_day and x.kind = 'extra' order by 1;
    return;
  end if;
  select schedule, active, true into v_grade, v_active, v_found from public.team_season_schedules where team_id = p_team and season = extract(year from p_day)::int;
  if coalesce(v_found, false) then
    if not v_active then v_grade := '[]'::jsonb; end if;
  else
    select training_schedule into v_grade from public.teams where id = p_team;
  end if;
  if jsonb_typeof(v_grade) = 'object' then
    select coalesce(jsonb_agg(value || jsonb_build_object('day', key::int)), '[]'::jsonb) into v_grade from jsonb_each(v_grade);
  end if;
  select * into ch from public.v2_training_changes where team_id = p_team and training_date = p_day and kind = 'change' limit 1;
  return query
    select case when ch.id is not null then to_char(ch.start_time, 'HH24:MI') else s->>'start' end,
           case when ch.id is not null then to_char(ch.end_time, 'HH24:MI') else s->>'end' end
      from jsonb_array_elements(coalesce(v_grade, '[]'::jsonb)) s
     where (s->>'day')::int = extract(dow from p_day)::int
    union all
    select to_char(x.start_time, 'HH24:MI'), to_char(x.end_time, 'HH24:MI')
      from public.v2_training_changes x where x.team_id = p_team and x.training_date = p_day and x.kind = 'extra'
    order by 1;
end $$;

-- 4. Tarefas abertas canceladas (não concluídas)
update public.tasks set status = 'cancelled', updated_at = now()
 where status in ('pending', 'in_progress') and created_at < timestamptz '2026-12-18 12:00:00-03';

commit;
