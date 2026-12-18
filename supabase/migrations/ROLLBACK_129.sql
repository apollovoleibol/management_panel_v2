-- Desfaz a 129: o ciclo em andamento volta a ser o ano de Brasília (2026 até 31/12), a grade e o aviso de véspera voltam a
-- ignorar o recesso, os treinos de 2026 voltam a terminar em 12/12, as chamadas liberadas voltam a olhar 3 dias para trás
-- e as tarefas canceladas pela 129 voltam ao status anterior. Definições copiadas da produção em 17/12/2026.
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

create or replace function private.portal_team_slots(p_team uuid, p_day date)
 returns table(start_time text, end_time text)
 language plpgsql stable security definer set search_path = '' as $$
declare v_grade jsonb; v_active boolean; v_found boolean; ch record;
begin
  if exists (select 1 from public.v2_training_cancellations where team_id = p_team and training_date = p_day) then return; end if;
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

create or replace function public.manager_open_trainings() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_today date := private.v2_today(); v_result jsonb;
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
  from private.v2_trainings(v_today - 2, v_today) t
  join public.teams tm on tm.id = t.team_id
  left join public.v2_training_substitutes s on s.team_id = t.team_id and s.training_date = t.training_date
  where not t.cancelled
    and not exists (select 1 from public.team_coaches tc where tc.team_id = t.team_id and tc.coach_id = v_uid)
    and (s.substitute_id is null or s.substitute_id = v_uid)
    and not exists (select 1 from public.attendance a where a.log_id = private.v2_main_log(t.team_id, t.training_date));
  return v_result;
end $$;

update public.tasks t set status = v.previous_status, updated_at = now()
  from private.virada_2027_tasks v where v.task_id = t.id and t.status = 'cancelled';
drop table if exists private.virada_2027_tasks;
commit;
