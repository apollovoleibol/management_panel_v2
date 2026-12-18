-- Desfaz a 129: o ciclo em andamento volta a ser o ano de Brasília (2026 até 31/12), a grade volta a ignorar o recesso
-- e os treinos de 2026 voltam a terminar em 12/12. As tarefas canceladas voltam a ficar pendentes.
begin;
create or replace function private.current_season_year() returns smallint
language sql stable set search_path = '' as $$
  select extract(year from (now() at time zone 'America/Sao_Paulo'))::smallint $$;
update public.seasons set opens_on = null where year = 2027;
update public.seasons set trainings_until = date '2026-12-12' where year = 2026;
create or replace function private.team_grade(p_team uuid, p_date date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select case when s.active then s.schedule else '[]'::jsonb end
       from public.team_season_schedules s
      where s.team_id = p_team and s.season = extract(year from p_date)::smallint),
    (select case when jsonb_typeof(t.training_schedule) = 'array' then t.training_schedule else '[]'::jsonb end
       from public.teams t where t.id = p_team),
    '[]'::jsonb) $$;
-- portal_team_slots: reaplicar a definição da migração 096 (sem o trecho do recesso).
update public.tasks set status = 'pending', updated_at = now()
 where status = 'cancelled' and title like 'Chamada pendente:%' and updated_at::date = date '2026-12-17';
commit;
