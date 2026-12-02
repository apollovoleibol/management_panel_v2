-- Desfaz a 068 e a 067. ATENÇÃO: se a virada (season_rollover) já foi APLICADA, teams.training_schedule e athletes.team_id já mudaram
-- e este script NÃO os devolve; a grade de 2026 está guardada em team_season_schedules (season = 2026) e os movimentos de atletas em
-- season_rollovers.summary. Salve esses dados antes de rodar (select * from public.team_season_schedules; select * from public.season_rollovers;).
begin;
drop function if exists public.season_rollover(smallint, boolean, boolean);
drop table if exists public.season_rollovers;
drop trigger if exists teams_grade_sync on public.teams;
drop function if exists private.teams_grade_sync();

-- Funções de volta ao texto original (048 e 026)
create or replace function private.v2_grade_minutes(p_team uuid, p_date date) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(greatest(0, extract(epoch from (private.v2_slot_end(s, t.training_duration_min) - (s->>'start')::time)) / 60)), 0)::integer
  from public.teams t
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(t.training_schedule) = 'array' then t.training_schedule else '[]'::jsonb end) s
  where t.id = p_team and nullif(s->>'start', '') is not null and (s->>'day') ~ '^[0-6]$'
    and (s->>'day')::int = extract(dow from p_date)::int;
$$;

create or replace function private.v2_trainings(p_from date, p_to date)
returns table (team_id uuid, training_date date, start_time time, end_time time, minutes integer,
               source text, change_id uuid, makeup_for date, cancelled boolean)
language sql stable security definer set search_path = '' as $$
  with days as (
    select d::date as d from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
  ),
  grade as (
    select t.id as team_id, days.d, (s->>'start')::time as st, private.v2_slot_end(s, t.training_duration_min) as en
    from public.teams t
    cross join days
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(t.training_schedule) = 'array' then t.training_schedule else '[]'::jsonb end) s
    where t.is_active is true and nullif(s->>'start', '') is not null and (s->>'day') ~ '^[0-6]$'
      and (s->>'day')::int = extract(dow from days.d)::int
  ),
  base as (
    select g.team_id, g.d, coalesce(c.start_time, g.st) as st, coalesce(c.end_time, g.en) as en,
           case when c.id is null then 'grade' else 'change' end as src, c.id as cid, c.makeup_for as mf
    from grade g
    left join public.v2_training_changes c
      on c.team_id = g.team_id and c.training_date = g.d and c.kind = 'change'
    union all
    select x.team_id, x.training_date, x.start_time, x.end_time, 'extra', x.id, x.makeup_for
    from public.v2_training_changes x
    join public.teams t on t.id = x.team_id and t.is_active is true
    where x.kind = 'extra' and x.training_date between p_from and p_to
  )
  select b.team_id, b.d, b.st, b.en, greatest(0, extract(epoch from (b.en - b.st)) / 60)::integer,
         b.src, b.cid, b.mf,
         exists (select 1 from public.v2_training_cancellations k
                 where k.team_id = b.team_id and k.training_date = b.d)
  from base b;
$$;

create or replace function public.manager_pay_forecast(p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_start date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month')::date;
  v_rate integer; v_daily integer; v_result jsonb;
begin
  if v_uid is null or not exists (select 1 from public.profiles where id = v_uid and is_active is true) then
    raise exception 'Active profile required' using errcode = '42501';
  end if;
  select r.hourly_cents, r.daily_cents into v_rate, v_daily from public.v2_coach_rates r where r.coach_id = v_uid;
  v_rate := coalesce(v_rate, 3000); v_daily := coalesce(v_daily, 0);

  with logs as (
    -- um treino por equipe e dia; horas pela duração gravada ou pela grade da equipe
    select l.team_id, (l.started_at at time zone 'America/Sao_Paulo')::date as d,
           max(l.duration_minutes) as minutes,
           bool_or(l.conducted_by is not null and l.conducted_by = v_uid
                   and not exists (select 1 from public.team_coaches tc where tc.team_id = l.team_id and tc.coach_id = v_uid)) as as_substitute
    from public.training_logs l
    where coalesce(l.conducted_by, l.coach_id) = v_uid
      and l.started_at >= (v_start - 1) and l.started_at < (v_end + 1)
    group by 1, 2
  ),
  trainings as (
    select g.team_id, g.d, t.name as team_name, g.as_substitute,
      round(coalesce(g.minutes,
        (select extract(epoch from ((s->>'end')::time - (s->>'start')::time)) / 60
           from jsonb_array_elements(case when jsonb_typeof(t.training_schedule) = 'array' then t.training_schedule else '[]'::jsonb end) s
          where (s->>'day')::int = extract(dow from g.d) and s->>'start' is not null and s->>'end' is not null
          limit 1),
        90)::numeric / 60, 2) as hours
    from logs g join public.teams t on t.id = g.team_id
    where g.d >= v_start and g.d < v_end
  ),
  comps as (
    select i.id, i.item_date, i.description, i.status,
      case when i.status = 'approved' and i.amount_cents is not null then i.amount_cents else v_daily end as value_cents
    from public.v2_coach_items i
    where i.coach_id = v_uid and i.kind = 'competition' and i.item_date >= v_start and i.item_date < v_end
  )
  select jsonb_build_object(
    'month', to_char(v_start, 'YYYY-MM'),
    'hourly_cents', v_rate,
    'daily_cents', v_daily,
    'training_hours', coalesce((select sum(hours) from trainings), 0),
    'training_count', (select count(*) from trainings),
    'substitute_count', (select count(*) from trainings where as_substitute),
    'training_cents', round(coalesce((select sum(hours) from trainings), 0) * v_rate),
    'competition_cents', coalesce((select sum(value_cents) from comps where status <> 'rejected'), 0),
    'trainings', coalesce((select jsonb_agg(jsonb_build_object('date', d, 'team', team_name, 'hours', hours, 'substitute', as_substitute) order by d desc) from trainings), '[]'::jsonb),
    'competitions', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'date', item_date, 'description', description, 'status', status, 'value_cents', value_cents) order by item_date desc) from comps), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

drop function if exists private.team_grade(uuid, date);
drop table if exists public.team_season_schedules;
drop policy if exists seasons_public_dates on public.seasons;
revoke select (year, trainings_from, trainings_until) on public.seasons from anon;
alter table public.seasons drop column if exists trainings_from, drop column if exists trainings_until;
commit;
