-- 068 · Rotina da virada de ciclo (01/01/2027): grade, equipes e atletas
--
-- APLICADA EM PRODUÇÃO em 02/12/2026 e verificada. Cria uma tabela de registro e uma função. Nada roda sozinho: só quando um administrador chama.
--   select public.season_rollover(2027);          -- ensaio: só conta e lista o que mudaria, não grava nada
--   select public.season_rollover(2027, true);    -- aplica (só a partir de 01/01/2027, ou com p_force = true)
-- O que a rotina faz, para o ciclo informado:
--   1. Grade: cada equipe com linha no ciclo (067) passa a ter teams.training_schedule = grade do ciclo
--      (o gatilho da 067 guarda antes a grade antiga como linha do ciclo anterior).
--   2. Equipes que não treinam no ciclo (linha com active = false, ex.: Escolinha D) ficam inativas, MAS só quando não sobra atleta ativo
--      nelas depois das mudanças do item 3 (quem ainda não rematriculou segue na equipe durante a tolerância). As que não puderam ser
--      inativadas aparecem em inactivation_blocked, com o número de atletas.
--   3. Atletas ativos com rematrícula concluída no ciclo e equipe escolhida diferente da atual (reenrollments.team_2027_id)
--      são movidos para a equipe escolhida (athletes.team_id). Quem não rematriculou NÃO é movido (segue a regra de tolerância do ciclo).
--   4. Lista também as equipes ativas sem grade no ciclo (teams_without_cycle_grade): continuam com a grade antiga até alguém decidir.
--      Não libera agendamento de equipes novas: lista as equipes ativas no ciclo que ainda estão fora do agendamento do chatbot
--      (available_for_booking = false) para o administrador decidir.
-- Idempotente: rodar de novo não repete nada. Cada aplicação fica registrada em public.season_rollovers.
begin;

create table if not exists public.season_rollovers (
  id bigint generated always as identity primary key,
  season smallint not null references public.seasons(year),
  applied_at timestamptz not null default now(),
  applied_by uuid,
  summary jsonb not null
);
alter table public.season_rollovers enable row level security;
revoke all on public.season_rollovers from anon, authenticated;
grant select on public.season_rollovers to authenticated;
drop policy if exists season_rollovers_read on public.season_rollovers;
create policy season_rollovers_read on public.season_rollovers for select to authenticated using (public.is_admin());

create or replace function public.season_rollover(p_season smallint, p_apply boolean default false, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_grades jsonb; v_inactive jsonb; v_blocked jsonb; v_nogrid jsonb; v_moves jsonb; v_hidden jsonb; v_summary jsonb; v_n_grades int := 0; v_n_inactive int := 0; v_n_moves int := 0;
begin
  if not (public.is_admin() or session_user in ('postgres', 'supabase_admin')) then
    raise exception 'Somente a administração executa a virada de ciclo.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.seasons where year = p_season) then
    raise exception 'O ciclo % não existe.', p_season using errcode = 'P0001';
  end if;
  if p_apply and not p_force and private.current_season_year() < p_season then
    raise exception 'O ciclo % ainda não começou. Rode o ensaio (sem aplicar) ou use p_force = true.', p_season using errcode = 'P0001';
  end if;

  -- 1. Equipes cuja grade muda (a do ciclo é diferente da atual de teams)
  select coalesce(jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name) order by t.name), '[]'::jsonb) into v_grades
    from public.teams t join public.team_season_schedules s on s.team_id = t.id and s.season = p_season and s.active
   where t.training_schedule is distinct from s.schedule;
  -- 2. Equipes sem treinos no ciclo: inativam as que ficam sem atleta ativo; as demais ficam bloqueadas (com a contagem)
  create temporary table if not exists pg_temp.rollover_stay (team_id uuid, n int) on commit drop;
  truncate pg_temp.rollover_stay;
  insert into pg_temp.rollover_stay
    select t.id, (select count(*) from public.athletes a where a.team_id = t.id and a.is_active is not false
                    and not exists (select 1 from public.reenrollments r where r.athlete_id = a.id and r.season = p_season and r.status = 'concluida'
                                      and r.team_2027_id is not null and r.team_2027_id is distinct from a.team_id))::int
      from public.teams t join public.team_season_schedules s on s.team_id = t.id and s.season = p_season and not s.active
     where t.is_active is true;
  select coalesce(jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name) order by t.name), '[]'::jsonb) into v_inactive
    from public.teams t join pg_temp.rollover_stay x on x.team_id = t.id where x.n = 0;
  select coalesce(jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name, 'athletes', x.n) order by t.name), '[]'::jsonb) into v_blocked
    from public.teams t join pg_temp.rollover_stay x on x.team_id = t.id where x.n > 0;
  select coalesce(jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name) order by t.name), '[]'::jsonb) into v_nogrid
    from public.teams t
   where t.is_active is true and jsonb_typeof(t.training_schedule) = 'array' and jsonb_array_length(t.training_schedule) > 0
     and not exists (select 1 from public.team_season_schedules s where s.team_id = t.id and s.season = p_season);
  -- 3. Atletas que mudam de equipe
  select coalesce(jsonb_agg(jsonb_build_object('athlete_id', a.id, 'from_team', a.team_id, 'to_team', r.team_2027_id) order by a.id), '[]'::jsonb) into v_moves
    from public.athletes a join public.reenrollments r on r.athlete_id = a.id and r.season = p_season and r.status = 'concluida'
   where a.is_active is not false and r.team_2027_id is not null and r.team_2027_id is distinct from a.team_id;
  -- 4. Equipes do ciclo ainda fora do agendamento
  select coalesce(jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name) order by t.name), '[]'::jsonb) into v_hidden
    from public.teams t join public.team_season_schedules s on s.team_id = t.id and s.season = p_season and s.active
   where t.is_active is true and t.available_for_booking is false;

  v_n_grades := jsonb_array_length(v_grades); v_n_inactive := jsonb_array_length(v_inactive); v_n_moves := jsonb_array_length(v_moves);

  if p_apply then
    update public.teams t set training_schedule = s.schedule
      from public.team_season_schedules s
     where s.team_id = t.id and s.season = p_season and s.active and t.training_schedule is distinct from s.schedule;
    update public.teams t set is_active = false from pg_temp.rollover_stay x where x.team_id = t.id and x.n = 0 and t.is_active is true;
    update public.athletes a set team_id = r.team_2027_id
      from public.reenrollments r
     where r.athlete_id = a.id and r.season = p_season and r.status = 'concluida'
       and a.is_active is not false and r.team_2027_id is not null and r.team_2027_id is distinct from a.team_id;
  end if;

  v_summary := jsonb_build_object('season', p_season, 'applied', p_apply, 'grades', v_grades, 'inactivated', v_inactive,
    'inactivation_blocked', v_blocked, 'teams_without_cycle_grade', v_nogrid, 'athletes_moved', v_moves, 'hidden_from_booking', v_hidden,
    'counts', jsonb_build_object('grades', v_n_grades, 'inactivated', v_n_inactive, 'inactivation_blocked', jsonb_array_length(v_blocked), 'teams_without_cycle_grade', jsonb_array_length(v_nogrid), 'athletes_moved', v_n_moves, 'hidden_from_booking', jsonb_array_length(v_hidden)));
  if p_apply then
    insert into public.season_rollovers (season, applied_by, summary) values (p_season, (select auth.uid()), v_summary);
  end if;
  return v_summary;
end $$;
revoke all on function public.season_rollover(smallint, boolean, boolean) from public, anon;
grant execute on function public.season_rollover(smallint, boolean, boolean) to authenticated;

commit;
