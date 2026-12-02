-- 067 · Grade de treinos por ciclo (2027) e leitura da grade pela data
--
-- APLICADA EM PRODUÇÃO em 02/12/2026 e verificada. Cria uma tabela e uma função, semeia a grade de 2027 e passa a ler a grade pela data
-- em três pontos do banco. Nada em teams.training_schedule é alterado: a grade de 2026 continua valendo para datas de 2026
-- e o arquivo de 2026 não muda.
--   * public.team_season_schedules(team_id, season): grade semanal da equipe naquele ciclo ([{day 0..6, start, end}], domingo = 0)
--     e se a equipe treina no ciclo (active). Equipe sem linha no ciclo usa teams.training_schedule (como sempre foi).
--   * private.team_grade(team, data): a grade que vale na data (linha do ciclo do ano da data; senão, teams.training_schedule).
--     Ciclo com active = false: sem treinos (ex.: Escolinha D em 2027).
--   * Passam a ler pela data: private.v2_grade_minutes, private.v2_trainings (048) e public.manager_pay_forecast (026).
--     O texto das três funções é o da migração original; só muda de onde vem a grade.
--   * Semeadura 2027 conforme o Comunicado 15/2026 e o Consolidado Adulto 2026 (migração 066), uma linha por equipe das ofertas.
-- Também: seasons.trainings_from/trainings_until (retorno e fim dos treinos do ciclo), lidos pela função enroll.
-- Ainda fora desta migração: Apps Script do chatbot, telas do Huddle e Manager App, rotina da virada.
begin;

create table if not exists public.team_season_schedules (
  team_id uuid not null references public.teams(id) on delete cascade,
  season smallint not null references public.seasons(year),
  schedule jsonb not null default '[]'::jsonb check (jsonb_typeof(schedule) = 'array'),
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (team_id, season)
);
comment on table public.team_season_schedules is 'Grade semanal de treinos de cada equipe por ciclo. Sem linha no ciclo, vale teams.training_schedule.';

alter table public.team_season_schedules enable row level security;
revoke all on public.team_season_schedules from anon, authenticated;
grant select on public.team_season_schedules to anon, authenticated;
grant insert, update, delete on public.team_season_schedules to authenticated;
drop policy if exists tss_read on public.team_season_schedules;
create policy tss_read on public.team_season_schedules for select to anon, authenticated using (true);
drop policy if exists tss_write on public.team_season_schedules;
create policy tss_write on public.team_season_schedules for all to authenticated
  using (public.is_admin() or (private.v2_role() = 'coordination' and private.v2_can('teams', 'edit')))
  with check (public.is_admin() or (private.v2_role() = 'coordination' and private.v2_can('teams', 'edit')));

create or replace function private.team_season_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); new.updated_by := (select auth.uid()); return new; end $$;
drop trigger if exists team_season_schedules_touch on public.team_season_schedules;
create trigger team_season_schedules_touch before insert or update on public.team_season_schedules
  for each row execute function private.team_season_touch();

-- A grade que vale numa data
create or replace function private.team_grade(p_team uuid, p_date date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select case when s.active then s.schedule else '[]'::jsonb end
       from public.team_season_schedules s
      where s.team_id = p_team and s.season = extract(year from p_date)::smallint),
    (select case when jsonb_typeof(t.training_schedule) = 'array' then t.training_schedule else '[]'::jsonb end
       from public.teams t where t.id = p_team),
    '[]'::jsonb) $$;
revoke all on function private.team_grade(uuid, date) from public, anon, authenticated;

-- Primeiro e último dia de treinos de cada ciclo (recesso de fim de ano). A matrícula nova usa o retorno do ciclo seguinte
-- como primeira data possível quando o ciclo atual já terminou. 2026: atividades até 12/12/2026; 2027: retorno em 18/01/2027.
alter table public.seasons add column if not exists trainings_from date, add column if not exists trainings_until date;
update public.seasons set trainings_until = '2026-12-12' where year = 2026 and trainings_until is null;
update public.seasons set trainings_from = '2027-01-18' where year = 2027 and trainings_from is null;
-- O chatbot (papel anon) lê só o ano e as datas de treino, para não oferecer data antes do retorno
grant select (year, trainings_from, trainings_until) on public.seasons to anon;
drop policy if exists seasons_public_dates on public.seasons;
create policy seasons_public_dates on public.seasons for select to anon using (true);

-- ─── Grade 2027 (domingo = 0 ... sábado = 6) ───────────────────────────────
-- Uma linha por equipe, a partir das ofertas da rematrícula; as ofertas de uma mesma equipe somam seus horários.
insert into public.team_season_schedules (team_id, season, schedule, active)
select x.team_id, 2027::smallint, jsonb_agg(jsonb_build_object('day', x.day, 'start', x.st, 'end', x.en) order by x.day, x.st), true
from (select distinct o.team_id, s.day, s.st, s.en
        from (values
  ('escolinha-b', 6, '13:30', '14:30'),
  ('escolinha-c', 2, '18:00', '19:00'), ('escolinha-c', 5, '18:00', '19:00'),
  ('pre-equipe', 6, '12:30', '13:30'),
  ('sub-17-18-m', 2, '16:30', '18:00'), ('sub-17-18-m', 4, '16:30', '18:00'),
  ('sub-16-17-f', 2, '15:00', '16:30'), ('sub-16-17-f', 4, '15:00', '16:30'), ('sub-16-17-f', 5, '15:00', '16:30'),
  ('johnson', 6, '10:30', '12:30'),
  ('pre-equipe-b', 2, '17:00', '18:00'), ('pre-equipe-b', 4, '17:00', '18:00'),
  ('sub-15-16-f', 1, '14:00', '15:30'), ('sub-15-16-f', 3, '14:00', '15:30'),
  ('sub-15-16-m', 2, '15:30', '17:00'), ('sub-15-16-m', 4, '15:30', '17:00'),
  ('adulto-misto-seg-qua', 1, '10:00', '11:00'), ('adulto-misto-seg-qua', 3, '10:00', '11:00'),
  ('adulto-misto-sex', 5, '15:00', '16:00'),
  ('aldrin', 6, '10:15', '12:15'),
  ('borman', 6, '12:15', '14:15'),
  ('collins', 5, '20:00', '22:00'),
  ('hopper', 3, '20:00', '22:00'),
  ('armstrong', 1, '19:00', '20:00'), ('armstrong', 3, '19:00', '20:00'), ('armstrong', 6, '09:00', '10:15')
        ) as s(key, day, st, en)
        join public.reenroll_offers o on o.key = s.key
       where o.team_id is not null) x
group by x.team_id
on conflict (team_id, season) do update set schedule = excluded.schedule, active = true;

-- Escolinha D não treina em 2027 (a equipe segue cadastrada até a virada)
insert into public.team_season_schedules (team_id, season, schedule, active)
select o.team_id, 2027::smallint, '[]'::jsonb, false from public.reenroll_offers o where o.key = 'escolinha-d' and o.team_id is not null
on conflict (team_id, season) do update set schedule = '[]'::jsonb, active = false;

-- ─── teams.training_schedule = grade do ciclo ATUAL ────────────────────────
-- Quem ainda lê teams.training_schedule (Manager App, Apps Script antigo) vê a grade do ciclo atual. Quando ela muda a partir de 2027:
--   * a grade antiga vira a linha do ciclo anterior, se ainda não existir (o arquivo de 2026 fica protegido, venha a mudança de onde vier);
--   * a nova grade passa a ser a linha do ciclo atual (as duas fontes não se separam).
-- Em 2026 o gatilho não faz nada. Em 2027, antes da virada, uma edição de teams.training_schedule que não siga a linha do ciclo é recusada
-- com mensagem clara (a grade semeada não pode ser apagada sem querer).
create or replace function private.teams_grade_sync() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_year smallint := private.current_season_year();
begin
  if v_year < 2027 or new.training_schedule is not distinct from old.training_schedule then return new; end if;
  -- Grade do ciclo já definida (semeada ou editada) e a mudança não a segue: recusa, para não apagar a grade do ciclo sem querer.
  -- Passa quem grava primeiro a linha do ciclo (Huddle) ou depois da virada (teams já igual à linha).
  if exists (select 1 from public.team_season_schedules s where s.team_id = new.id and s.season = v_year and s.active
               and s.schedule is distinct from new.training_schedule and s.schedule is distinct from old.training_schedule) then
    raise exception 'A grade de % já está definida em team_season_schedules. Aplique a virada (season_rollover) ou edite a grade do ciclo no Huddle.', v_year
      using errcode = 'P0001';
  end if;
  if jsonb_typeof(old.training_schedule) = 'array' and jsonb_array_length(old.training_schedule) > 0
     and exists (select 1 from public.seasons where year = v_year - 1) then
    insert into public.team_season_schedules (team_id, season, schedule, active)
    values (old.id, v_year - 1, old.training_schedule, true) on conflict (team_id, season) do nothing;
  end if;
  insert into public.team_season_schedules (team_id, season, schedule, active)
  values (new.id, v_year, case when jsonb_typeof(new.training_schedule) = 'array' then new.training_schedule else '[]'::jsonb end,
          jsonb_typeof(new.training_schedule) = 'array' and jsonb_array_length(new.training_schedule) > 0)
  on conflict (team_id, season) do update set schedule = excluded.schedule, active = excluded.active or public.team_season_schedules.active;
  return new;
end $$;
revoke all on function private.teams_grade_sync() from public, anon, authenticated;
drop trigger if exists teams_grade_sync on public.teams;
create trigger teams_grade_sync after update of training_schedule on public.teams
  for each row execute function private.teams_grade_sync();

-- ─── Leitura da grade pela data ────────────────────────────────────────────
create or replace function private.v2_grade_minutes(p_team uuid, p_date date) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(greatest(0, extract(epoch from (private.v2_slot_end(s, t.training_duration_min) - (s->>'start')::time)) / 60)), 0)::integer
  from public.teams t
  cross join lateral jsonb_array_elements(private.team_grade(t.id, p_date)) s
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
    cross join lateral jsonb_array_elements(private.team_grade(t.id, days.d)) s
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
           from jsonb_array_elements(private.team_grade(t.id, g.d)) s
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

commit;
