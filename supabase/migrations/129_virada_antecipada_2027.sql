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
--   4. Chamadas liberadas (manager_open_trainings) só a partir de 17/12/2026: as de 14 a 16/12 sem chamada saem da lista.
--   5. As tarefas ainda abertas (8 "Chamada pendente", de 21/11 a 16/12, na leitura de 17/12) ficam canceladas, não concluídas.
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

-- 4. Chamadas liberadas (substituto) só a partir da abertura do ciclo em andamento: as de 14 a 16/12 deixam de aparecer
create or replace function public.manager_open_trainings() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_today date := private.v2_today(); v_result jsonb;
  v_from date := greatest(v_today - 2, coalesce((select max(s.opens_on) from public.seasons s where s.opens_on <= v_today), v_today - 2));
begin
  if v_uid is null or coalesce(private.v2_role(), '') not in ('coach', 'admin') then
    raise exception 'Acesso restrito aos técnicos.' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'team_id', t.team_id, 'team_name', tm.name, 'team_color', tm.color_hex, 'date', t.training_date,
      'start', to_char(t.start_time, 'HH24:MI'), 'end', to_char(t.end_time, 'HH24:MI'), 'minutes', t.minutes,
      'source', t.source, 'mine', s.substitute_id = v_uid,
      'titulars', (select string_agg(p.full_name, ', ' order by tc.is_head desc nulls last, p.full_name)
                   from public.team_coaches tc join public.profiles p on p.id = tc.coach_id and p.is_active is true
                   where tc.team_id = t.team_id)
    ) order by t.training_date desc, t.start_time), '[]'::jsonb)
  into v_result
  from private.v2_trainings(v_from, v_today) t
  join public.teams tm on tm.id = t.team_id
  left join public.v2_training_substitutes s on s.team_id = t.team_id and s.training_date = t.training_date
  where not t.cancelled
    and not exists (select 1 from public.team_coaches tc where tc.team_id = t.team_id and tc.coach_id = v_uid)
    and (s.substitute_id is null or s.substitute_id = v_uid)
    and not exists (select 1 from public.attendance a where a.log_id = private.v2_main_log(t.team_id, t.training_date));
  return v_result;
end $$;

-- 5. Tarefas abertas canceladas (não concluídas). A lista fica guardada para o ROLLBACK_129.
create table if not exists private.virada_2027_tasks (task_id uuid primary key, previous_status text not null);
insert into private.virada_2027_tasks (task_id, previous_status)
  select id, status from public.tasks where status in ('pending', 'in_progress') on conflict do nothing;
update public.tasks set status = 'cancelled', updated_at = now() where status in ('pending', 'in_progress');

commit;
