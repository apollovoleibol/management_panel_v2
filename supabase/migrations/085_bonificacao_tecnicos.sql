-- 085 · Bonificação dos técnicos (a partir de 2027) e Avaliação Mensal na Área do Atleta.
--   Valor extra, em % sobre as horas de treino aprovadas (hora-aula x horas), por três critérios:
--     1. Chamadas no prazo     : todas as chamadas do mês feitas até 30 min depois do fim de cada treino  → +5%
--     2. Presença da equipe    : presença média do mês acima de 75% → +5% (1 equipe), +7% (2) ou +10% (3 ou mais)
--     3. Avaliação Mensal      : nota 0 a 100 (média das 3 notas 0 a 5, sobre 5). De 70 a 80 → +2%; acima de 80 → +5%
--   Perda do benefício: 2 ou mais substituições pedidas pelo próprio técnico no mês zeram o bônus,
--   qualquer que seja o critério atingido.
--   Tudo (percentuais, limites, dia de abertura da avaliação) fica em v2_bonus_settings e é editável no Huddle.
--   O cálculo mora numa função só (private.v2_coach_bonus): Huddle (Folha) e Manager App leem a mesma resposta.
--   No pagamento da folha o resultado é congelado (v2_coach_bonus_snapshots): mudança posterior de regra
--   ou de dado não altera um mês pago. Não vale para meses antes de effective_from (2027-01-01).
begin;

-- ─── 1. Configuração (uma linha) ─────────────────────────────────────────────
create table if not exists public.v2_bonus_settings (
  singleton boolean primary key default true check (singleton),
  settings jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.v2_bonus_settings enable row level security;
revoke all on public.v2_bonus_settings from public, anon, authenticated;

create or replace function private.bonus_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'effective_from', '2027-01-01',
    'calls_pct', 5, 'call_grace_min', 30,
    'presence_threshold', 75, 'presence_pct_1', 5, 'presence_pct_2', 7, 'presence_pct_3', 10,
    'eval_low_from', 70, 'eval_high_above', 80, 'eval_low_pct', 2, 'eval_high_pct', 5,
    'eval_open_day', 20, 'eval_min_responses', 3,
    'subs_limit', 2)
$$;

create or replace function private.bonus_settings() returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.bonus_defaults() || coalesce((select b.settings from public.v2_bonus_settings b where b.singleton), '{}'::jsonb)
$$;

-- ─── 2. Horário em que a chamada foi feita ───────────────────────────────────
-- call_recorded_at: gravado pelo servidor quando a primeira presença entra. Chamada feita sem internet
-- chega depois; o Manager App então informa o horário do aparelho (manager_call_device_time), que só
-- vale para chamada marcada como offline, nunca no futuro e nunca antes do treino.
alter table public.training_logs add column if not exists call_recorded_at timestamptz;
alter table public.training_logs add column if not exists call_time_source text
  check (call_time_source is null or call_time_source in ('server', 'device'));

create or replace function private.v2_stamp_call_time() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.training_logs l set call_recorded_at = now(), call_time_source = 'server'
    where l.id = new.log_id and l.call_recorded_at is null;
  return new;
end $$;
drop trigger if exists v2_stamp_call_time on public.attendance;
create trigger v2_stamp_call_time after insert on public.attendance
  for each row execute function private.v2_stamp_call_time();

create or replace function public.manager_call_device_time(p_team uuid, p_date date, p_at timestamptz) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_log uuid; v_l record;
begin
  if not private.v2_can_call(p_team, p_date) then
    raise exception 'Você não tem acesso à chamada desta equipe nesta data.' using errcode = '42501';
  end if;
  v_log := private.v2_main_log(p_team, p_date);
  if v_log is null or p_at is null then return jsonb_build_object('ok', false); end if;
  select * into v_l from public.training_logs where id = v_log;
  if v_l.offline_created is not true or v_l.call_time_source = 'device' then return jsonb_build_object('ok', false); end if;
  if p_at > now() or p_at < v_l.started_at then return jsonb_build_object('ok', false); end if;
  update public.training_logs set call_recorded_at = least(coalesce(call_recorded_at, p_at), p_at), call_time_source = 'device' where id = v_log;
  return jsonb_build_object('ok', true);
end $$;

-- ─── 3. Avaliação Mensal (atleta ou responsável avalia a equipe) ─────────────
create table if not exists public.v2_coach_evals (
  id uuid primary key default gen_random_uuid(),
  month date not null check (extract(day from month) = 1),
  team_id uuid not null references public.teams(id) on delete cascade,
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  professionalism smallint not null check (professionalism between 0 and 5),
  training_quality smallint not null check (training_quality between 0 and 5),
  communication smallint not null check (communication between 0 and 5),
  comment text check (comment is null or char_length(comment) <= 600),
  answered_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (month, team_id, athlete_id)
);
create index if not exists v2_coach_evals_team_month on public.v2_coach_evals(team_id, month);
alter table public.v2_coach_evals enable row level security;
revoke all on public.v2_coach_evals from public, anon, authenticated;

-- Janela da avaliação do mês corrente (fuso de São Paulo): abre no dia configurado e fecha ao fim do último dia
create or replace function private.eval_window() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_today date := private.v2_today(); v_start date := date_trunc('month', private.v2_today())::date;
  v_last date; v_open int := (private.bonus_settings()->>'eval_open_day')::int;
begin
  v_last := (v_start + interval '1 month' - interval '1 day')::date;
  return jsonb_build_object('month', v_start, 'opens_on', v_start + (v_open - 1), 'closes_on', v_last,
    'open', v_today >= v_start + (v_open - 1), 'days_left', v_last - v_today, 'today', v_today);
end $$;

-- O atleta só avalia equipe em que treinou no mês (ao menos uma presença)
create or replace function private.eval_eligible(p_athlete uuid, p_month date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.attendance a join public.training_logs l on l.id = a.log_id
    where a.athlete_id = p_athlete and a.status = 'present'
      and l.started_at >= (p_month::timestamp at time zone 'America/Sao_Paulo')
      and l.started_at < ((p_month + interval '1 month')::timestamp at time zone 'America/Sao_Paulo'))
$$;

-- Área do Atleta: o que há para avaliar (todos os atletas da conta)
create or replace function public.my_eval_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_w jsonb := private.eval_window(); v_month date := (v_w->>'month')::date; v_list jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('athlete_id', a.id, 'athlete_name', a.full_name, 'team_id', t.id, 'team_name', t.name,
      'coaches', (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb) from public.team_coaches tc
                  join public.profiles p on p.id = tc.coach_id where tc.team_id = t.id and p.is_active is true),
      'done', exists (select 1 from public.v2_coach_evals e where e.month = v_month and e.team_id = t.id and e.athlete_id = a.id))
    order by a.full_name), '[]'::jsonb)
  into v_list
  from public.athletes a join public.teams t on t.id = a.team_id and t.is_active is true
  where a.is_active is true and private.v2_portal_link(a.id) and private.eval_eligible(a.id, v_month)
    and exists (select 1 from public.team_coaches tc where tc.team_id = t.id);
  return v_w || jsonb_build_object('items', v_list);
end $$;

create or replace function public.eval_submit(p_athlete uuid, p_prof int, p_quality int, p_comm int, p_comment text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_w jsonb := private.eval_window(); v_month date := (v_w->>'month')::date; v_team uuid; v_c text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  if not private.v2_portal_link(p_athlete) then raise exception 'Atleta não encontrado na sua conta.' using errcode = '42501'; end if;
  if (v_w->>'open')::boolean is not true then raise exception 'A Avaliação Mensal abre no dia % deste mês.', extract(day from (v_w->>'opens_on')::date)::int using errcode = 'P0001'; end if;
  if p_prof is null or p_quality is null or p_comm is null or least(p_prof, p_quality, p_comm) < 0 or greatest(p_prof, p_quality, p_comm) > 5 then
    raise exception 'Dê uma nota de 0 a 5 em cada item.' using errcode = 'P0001';
  end if;
  if v_c is not null and char_length(v_c) > 600 then raise exception 'O comentário pode ter até 600 caracteres.' using errcode = 'P0001'; end if;
  select a.team_id into v_team from public.athletes a where a.id = p_athlete and a.is_active is true;
  if v_team is null or not private.eval_eligible(p_athlete, v_month) then
    raise exception 'A avaliação é de quem treinou neste mês.' using errcode = 'P0001';
  end if;
  insert into public.v2_coach_evals(month, team_id, athlete_id, professionalism, training_quality, communication, comment, answered_by)
    values (v_month, v_team, p_athlete, p_prof, p_quality, p_comm, v_c, (select auth.uid()))
    on conflict (month, team_id, athlete_id) do nothing;
  if not found then raise exception 'Esta avaliação já foi enviada neste mês.' using errcode = 'P0001'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- ─── 4. Substituições pedidas pelo próprio técnico ───────────────────────────
-- Conta o treino da equipe do técnico em que ELE indicou outro técnico (assigned_by = ele, e ele é titular da equipe).
-- Substituto que se oferece sozinho e substituição lançada pela administração não entram.

-- ─── 5. O cálculo ────────────────────────────────────────────────────────────
create or replace function private.v2_coach_bonus(p_coach uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s jsonb := private.bonus_settings();
  v_start date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month')::date;
  v_today date := private.v2_today();
  v_grace int := (s->>'call_grace_min')::int;
  v_applies boolean := v_start >= (s->>'effective_from')::date;
  v_closed boolean := v_today >= v_end;
  v_frozen jsonb;
  c_exp int; c_ok int; c_late int; c_miss int; c_unv int; c_pend int; c_list jsonb; c_met boolean; c_pct numeric := 0;
  p_pres int; p_abs int; p_teams int; p_pc numeric; p_met boolean; p_tier numeric := 0; p_pct numeric := 0; p_list jsonb;
  e_n int; e_score numeric; e_met boolean := false; e_pct numeric := 0; e_status text; e_list jsonb; e_comments jsonb;
  b_n int; b_list jsonb; b_pen boolean; b_warn boolean;
  v_earned numeric; v_final numeric; v_base int; v_cents int;
begin
  select z.snapshot into v_frozen from public.v2_coach_bonus_snapshots z where z.coach_id = p_coach and z.month = v_start;
  if v_frozen is not null then return v_frozen || jsonb_build_object('frozen', true); end if;

  -- 5.1 Chamadas no prazo. Responsável pela chamada: o titular, ou o substituto do dia (que a faz no lugar dele).
  with mine as (select tc.team_id from public.team_coaches tc join public.teams t on t.id = tc.team_id and t.is_active is true where tc.coach_id = p_coach),
  tr as (
    select x.team_id, x.training_date, tm.name as team_name, x.start_time, x.end_time,
           ((x.training_date + x.end_time) at time zone 'America/Sao_Paulo') + make_interval(mins => v_grace) as deadline,
           sub.substitute_id
    from private.v2_trainings(v_start, v_end - 1) x
    join public.teams tm on tm.id = x.team_id
    left join public.v2_training_substitutes sub on sub.team_id = x.team_id and sub.training_date = x.training_date
    where not x.cancelled
      and ((x.team_id in (select team_id from mine) and sub.substitute_id is null) or sub.substitute_id = p_coach)
  ),
  st as (
    select tr.*, l.id as log_id, l.offline_created, l.call_time_source,
      exists (select 1 from public.attendance a where a.log_id = l.id) as has_call,
      coalesce(l.call_recorded_at, (select min(a.created_at) from public.attendance a where a.log_id = l.id)) as called_at
    from tr left join lateral (select private.v2_main_log(tr.team_id, tr.training_date) as id) m on true
    left join public.training_logs l on l.id = m.id
  ),
  k as (
    select st.*, case
      when st.deadline > now() and not st.has_call then 'pending'
      when not st.has_call then 'missing'
      when st.offline_created is true and st.call_time_source is distinct from 'device' then 'unverified'
      when st.called_at > st.deadline then 'late'
      else 'ontime' end as state
    from st
  )
  select count(*) filter (where state <> 'pending'), count(*) filter (where state in ('ontime', 'unverified')),
         count(*) filter (where state = 'late'), count(*) filter (where state = 'missing'),
         count(*) filter (where state = 'unverified'), count(*) filter (where state = 'pending'),
         coalesce(jsonb_agg(jsonb_build_object('date', training_date, 'team', team_name, 'end', to_char(end_time, 'HH24:MI'),
           'state', state, 'called_at', case when called_at is null then null else to_char(called_at at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI') end,
           'source', call_time_source, 'as_substitute', substitute_id is not null) order by training_date, start_time) filter (where state in ('late', 'missing', 'unverified', 'pending')), '[]'::jsonb)
  into c_exp, c_ok, c_late, c_miss, c_unv, c_pend, c_list from k;
  c_met := v_applies and c_exp > 0 and c_ok = c_exp and c_pend = 0 and v_closed;
  -- durante o mês: "no caminho" enquanto nenhuma chamada falhou
  if c_met then c_pct := (s->>'calls_pct')::numeric; end if;

  -- 5.2 Presença da equipe (presentes ÷ (presentes + faltas); falta justificada e lesão ficam fora da conta)
  with mine as (select tc.team_id from public.team_coaches tc join public.teams t on t.id = tc.team_id and t.is_active is true where tc.coach_id = p_coach),
  tr as (
    select x.team_id, x.training_date, tm.name as team_name from private.v2_trainings(v_start, v_end - 1) x
    join public.teams tm on tm.id = x.team_id
    where not x.cancelled and x.team_id in (select team_id from mine) and x.training_date < v_today + 1
  ),
  pr as (
    select tr.team_id, tr.team_name,
      count(*) filter (where a.status = 'present') as pres, count(*) filter (where a.status = 'absent') as falt
    from tr left join lateral (select private.v2_main_log(tr.team_id, tr.training_date) as id) m on true
    left join public.attendance a on a.log_id = m.id
    group by tr.team_id, tr.team_name
  )
  select coalesce(sum(pres), 0), coalesce(sum(falt), 0), count(*) filter (where pres + falt > 0),
         coalesce(jsonb_agg(jsonb_build_object('team', team_name, 'present', pres, 'absent', falt,
           'percent', case when pres + falt > 0 then round(100.0 * pres / (pres + falt), 1) end) order by team_name) filter (where pres + falt > 0), '[]'::jsonb)
  into p_pres, p_abs, p_teams, p_list from pr;
  p_pc := case when p_pres + p_abs > 0 then round(100.0 * p_pres / (p_pres + p_abs), 1) end;
  p_tier := case when p_teams >= 3 then (s->>'presence_pct_3')::numeric when p_teams = 2 then (s->>'presence_pct_2')::numeric
                 when p_teams = 1 then (s->>'presence_pct_1')::numeric else 0 end;
  p_met := v_applies and v_closed and p_pc is not null and p_pc > (s->>'presence_threshold')::numeric;
  if p_met then p_pct := p_tier; end if;

  -- 5.3 Avaliação Mensal: nota 0-100 = média dos 3 itens ÷ 5; média de todas as respostas das equipes do técnico
  with mine as (select tc.team_id from public.team_coaches tc where tc.coach_id = p_coach),
  r as (
    select e.*, tm.name as team_name from public.v2_coach_evals e join public.teams tm on tm.id = e.team_id
    where e.month = v_start and e.team_id in (select team_id from mine)
  ),
  per as (
    select team_name, count(*) as n, round(avg(professionalism), 1) as prof, round(avg(training_quality), 1) as qual, round(avg(communication), 1) as comm,
           round(avg((professionalism + training_quality + communication) / 3.0 / 5 * 100), 1) as score
    from r group by team_name
  )
  select (select count(*) from r), (select round(avg((professionalism + training_quality + communication) / 3.0 / 5 * 100), 1) from r),
         coalesce((select jsonb_agg(jsonb_build_object('team', team_name, 'responses', n, 'professionalism', prof, 'quality', qual,
           'communication', comm, 'score', score) order by team_name) from per), '[]'::jsonb),
         -- comentários sem identificar quem escreveu; só aparecem com 3 ou mais respostas na equipe
         coalesce((select jsonb_agg(jsonb_build_object('team', r.team_name, 'text', r.comment) order by r.created_at desc)
           from r where r.comment is not null and (select count(*) from r r2 where r2.team_id = r.team_id) >= 3), '[]'::jsonb)
  into e_n, e_score, e_list, e_comments;
  e_status := case when e_n < (s->>'eval_min_responses')::int then 'insufficient' else 'ok' end;
  if v_applies and v_closed and e_status = 'ok' then
    if e_score > (s->>'eval_high_above')::numeric then e_met := true; e_pct := (s->>'eval_high_pct')::numeric;
    elsif e_score >= (s->>'eval_low_from')::numeric then e_met := true; e_pct := (s->>'eval_low_pct')::numeric; end if;
  end if;

  -- 5.4 Substituições pedidas pelo próprio técnico
  select count(*), coalesce(jsonb_agg(jsonb_build_object('date', sb.training_date, 'team', tm.name, 'substitute', pf.full_name) order by sb.training_date), '[]'::jsonb)
  into b_n, b_list
  from public.v2_training_substitutes sb
  join public.teams tm on tm.id = sb.team_id
  left join public.profiles pf on pf.id = sb.substitute_id
  where sb.assigned_by = p_coach and sb.substitute_id <> p_coach and sb.training_date >= v_start and sb.training_date < v_end
    and exists (select 1 from public.team_coaches tc where tc.team_id = sb.team_id and tc.coach_id = p_coach);

  v_earned := c_pct + p_pct + e_pct;
  b_pen := b_n >= (s->>'subs_limit')::int and v_earned > 0;
  b_warn := b_n = (s->>'subs_limit')::int - 1;
  v_final := case when b_pen then 0 else v_earned end;
  select coalesce(sum(i.amount_cents), 0)::int into v_base from public.v2_coach_items i
    where i.coach_id = p_coach and i.kind = 'training' and i.status = 'approved' and i.item_date >= v_start and i.item_date < v_end;
  v_cents := round(v_base * v_final / 100)::int;

  return jsonb_build_object('month', to_char(v_start, 'YYYY-MM'), 'applies', v_applies, 'closed', v_closed, 'frozen', false,
    'effective_from', s->>'effective_from',
    'rules', jsonb_build_object('calls_pct', s->'calls_pct', 'call_grace_min', s->'call_grace_min', 'presence_threshold', s->'presence_threshold',
      'presence_pct_1', s->'presence_pct_1', 'presence_pct_2', s->'presence_pct_2', 'presence_pct_3', s->'presence_pct_3',
      'eval_low_from', s->'eval_low_from', 'eval_high_above', s->'eval_high_above', 'eval_low_pct', s->'eval_low_pct', 'eval_high_pct', s->'eval_high_pct',
      'eval_min_responses', s->'eval_min_responses', 'eval_open_day', s->'eval_open_day', 'subs_limit', s->'subs_limit'),
    'calls', jsonb_build_object('expected', c_exp, 'on_time', c_ok, 'late', c_late, 'missing', c_miss, 'unverified', c_unv, 'pending', c_pend,
      'met', c_met, 'pct', c_pct, 'items', c_list),
    'presence', jsonb_build_object('percent', p_pc, 'present', p_pres, 'absent', p_abs, 'teams', p_teams, 'tier_pct', p_tier,
      'met', p_met, 'pct', p_pct, 'per_team', p_list),
    'evaluation', jsonb_build_object('score', e_score, 'responses', e_n, 'status', e_status, 'met', e_met, 'pct', e_pct, 'per_team', e_list, 'comments', e_comments),
    'substitutions', jsonb_build_object('count', b_n, 'limit', (s->>'subs_limit')::int, 'penalty', b_pen, 'warning', b_warn, 'items', b_list),
    'earned_pct', v_earned, 'final_pct', v_final, 'lost_pct', case when b_pen then v_earned else 0 end,
    'base_cents', v_base, 'bonus_cents', case when v_applies and v_closed then v_cents else 0 end,
    'potential_pct', (s->>'calls_pct')::numeric + (s->>'presence_pct_3')::numeric + (s->>'eval_high_pct')::numeric);
end $$;

-- ─── 6. Congelamento no pagamento ────────────────────────────────────────────
create table if not exists public.v2_coach_bonus_snapshots (
  coach_id uuid not null references public.profiles(id),
  month date not null check (extract(day from month) = 1),
  snapshot jsonb not null,
  base_cents integer not null,
  bonus_cents integer not null check (bonus_cents >= 0),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  primary key (coach_id, month)
);
alter table public.v2_coach_bonus_snapshots enable row level security;
revoke all on public.v2_coach_bonus_snapshots from public, anon, authenticated;
alter table public.v2_coach_payouts add column if not exists bonus_cents integer not null default 0 check (bonus_cents >= 0);

-- p_expected_cents: o valor que a administração viu na tela e pagou por PIX. Se mudou (regra ou dado alterado
-- no meio do caminho), recusa em vez de registrar um pagamento diferente do que saiu da conta.
drop function if exists public.v2_record_coach_payout(uuid, date);
create or replace function public.v2_record_coach_payout(p_coach uuid, p_month date, p_expected_cents integer default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_total integer; v_pending integer; v_count integer; v_name text; v_bonus jsonb; v_bonus_cents integer := 0;
begin
  if not private.v2_can('payments', 'edit') or not private.v2_can('finance', 'edit') then
    raise exception 'Seu perfil não pode registrar pagamentos (precisa editar Folha dos técnicos e Financeiro).' using errcode = '42501';
  end if;
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception 'Mês inválido.';
  end if;
  perform 1 from public.v2_coach_rates r where r.coach_id = p_coach for update;
  if not found then raise exception 'Defina a hora-aula do técnico primeiro.'; end if;
  if exists (select 1 from public.v2_coach_payouts p where p.coach_id = p_coach and p.month = p_month) then
    raise exception 'O pagamento deste técnico neste mês já foi registrado.';
  end if;
  select count(*) filter (where i.status = 'approved'),
         count(*) filter (where i.status = 'pending' or (i.status = 'approved' and i.amount_cents is null)),
         coalesce(sum(i.amount_cents) filter (where i.status = 'approved'), 0)
    into v_count, v_pending, v_total
    from public.v2_coach_items i
    where i.coach_id = p_coach and i.item_date >= p_month and i.item_date < (p_month + interval '1 month')::date;
  if v_pending > 0 then
    raise exception 'Ainda há % lançamento(s) aguardando revisão neste mês.', v_pending;
  end if;
  if v_count = 0 or v_total <= 0 then
    raise exception 'Não há valor aprovado para pagar neste mês.';
  end if;
  -- Bonificação: só existe com o mês encerrado; calculada agora e congelada junto com o pagamento.
  -- Pagar antes do fim do mês fecharia o mês sem bônus para sempre, então a partir de 2027 é recusado.
  v_bonus := private.v2_coach_bonus(p_coach, p_month);
  if (v_bonus->>'applies')::boolean and not (v_bonus->>'closed')::boolean then
    raise exception 'A bonificação só é calculada depois do último dia do mês. Registre o pagamento de % a partir de %.',
      to_char(p_month, 'MM/YYYY'), to_char((p_month + interval '1 month')::date, 'DD/MM');
  end if;
  if (v_bonus->>'applies')::boolean then
    v_bonus_cents := coalesce((v_bonus->>'bonus_cents')::int, 0);
    insert into public.v2_coach_bonus_snapshots(coach_id, month, snapshot, base_cents, bonus_cents, created_by)
      values (p_coach, p_month, v_bonus || jsonb_build_object('frozen_at', now()), (v_bonus->>'base_cents')::int, v_bonus_cents, auth.uid());
  end if;
  v_total := v_total + v_bonus_cents;
  if p_expected_cents is not null and p_expected_cents <> v_total then
    raise exception 'O valor mudou: a tela mostrava R$ % e agora é R$ %. Atualize a folha e confirme de novo.',
      to_char(p_expected_cents / 100.0, 'FM999G990D00'), to_char(v_total / 100.0, 'FM999G990D00') using errcode = 'P0001';
  end if;
  select p.full_name into v_name from public.profiles p where p.id = p_coach;
  insert into public.v2_coach_payouts(coach_id, month, amount_cents, bonus_cents, paid_by)
    values (p_coach, p_month, v_total, v_bonus_cents, auth.uid());
  insert into public.v2_finance_manual(entry_date, description, category, direction, amount_cents, created_by)
    values (current_date, 'Pagamento técnico ' || coalesce(v_name, p_coach::text) || ' — ' || to_char(p_month, 'MM/YYYY')
      || case when v_bonus_cents > 0 then ' (inclui bonificação)' else '' end, 'Folha técnica', 'out', v_total, auth.uid());
  return v_total;
end;
$$;
revoke all on function public.v2_record_coach_payout(uuid, date, integer) from public, anon;
grant execute on function public.v2_record_coach_payout(uuid, date, integer) to authenticated;

-- ─── 7. Leitura: Huddle (Folha) e Manager App ────────────────────────────────
-- O técnico não vê média de equipe com menos de 3 respostas (com poucas respostas dá para saber quem respondeu)
-- nem a nota geral com menos de 3. A conta do bônus usa tudo; a administração vê tudo.
create or replace function private.bonus_redact(b jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare ev jsonb := b->'evaluation';
begin
  if ev is null then return b; end if;
  ev := jsonb_set(ev, '{per_team}', coalesce((select jsonb_agg(case when (x->>'responses')::int >= 3 then x
      else jsonb_build_object('team', x->>'team', 'responses', (x->>'responses')::int, 'hidden', true) end)
    from jsonb_array_elements(ev->'per_team') x), '[]'::jsonb));
  if (ev->>'responses')::int < 3 then ev := ev || jsonb_build_object('score', null, 'score_hidden', true); end if;
  return jsonb_set(b, '{evaluation}', ev);
end $$;

create or replace function public.coach_bonus(p_coach uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_month is null then raise exception 'Mês inválido.' using errcode = 'P0001'; end if;
  if not ((select auth.uid()) = p_coach and private.v2_role() in ('coach', 'admin') or private.v2_can('payments', 'view')) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if private.v2_can('payments', 'view') then return private.v2_coach_bonus(p_coach, p_month); end if;
  return private.bonus_redact(private.v2_coach_bonus(p_coach, p_month));
end $$;

-- Manager App: o mês pedido, os 6 anteriores (só os pagos, congelados) e a sequência de meses com bônus
create or replace function public.manager_my_bonus(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_hist jsonb; v_streak int := 0; r record;
begin
  if v_uid is null or private.v2_role() not in ('coach', 'admin') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('month', to_char(z.month, 'YYYY-MM'), 'final_pct', (z.snapshot->>'final_pct')::numeric,
      'lost_pct', (z.snapshot->>'lost_pct')::numeric, 'bonus_cents', z.bonus_cents) order by z.month desc), '[]'::jsonb)
    into v_hist from (select * from public.v2_coach_bonus_snapshots where coach_id = v_uid order by month desc limit 6) z;
  for r in select z.snapshot, z.month from public.v2_coach_bonus_snapshots z where z.coach_id = v_uid order by z.month desc loop
    exit when coalesce((r.snapshot->>'final_pct')::numeric, 0) <= 0; v_streak := v_streak + 1;
  end loop;
  return jsonb_build_object('bonus', private.bonus_redact(private.v2_coach_bonus(v_uid, p_month)), 'history', v_hist, 'streak', v_streak,
    'window', private.eval_window());
end $$;

-- Parâmetros: leitura para a equipe; só quem edita Configurações altera
create or replace function public.bonus_settings_get() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.v2_role() is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return private.bonus_settings();
end $$;

create or replace function public.bonus_settings_save(p_settings jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v jsonb; k text; n numeric;
  keys text[] := array['calls_pct','call_grace_min','presence_threshold','presence_pct_1','presence_pct_2','presence_pct_3',
    'eval_low_from','eval_high_above','eval_low_pct','eval_high_pct','eval_open_day','eval_min_responses','subs_limit'];
begin
  if not private.v2_can('settings', 'edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if jsonb_typeof(p_settings) is distinct from 'object' then raise exception 'Configurações inválidas.' using errcode = '22023'; end if;
  v := private.bonus_settings();
  foreach k in array keys loop
    if p_settings ? k then
      n := (p_settings->>k)::numeric;
      if n is null or n < 0 or n <> trunc(n) then raise exception 'Valor inválido em %.', k using errcode = '22023'; end if;
      v := v || jsonb_build_object(k, n::int);
    end if;
  end loop;
  if (v->>'eval_open_day')::int not between 1 and 28 then raise exception 'O dia de abertura da avaliação deve ser de 1 a 28.' using errcode = '22023'; end if;
  if (v->>'presence_threshold')::int > 100 or (v->>'eval_low_from')::int > (v->>'eval_high_above')::int or (v->>'eval_high_above')::int > 100 then
    raise exception 'Confira os limites de presença e de nota.' using errcode = '22023';
  end if;
  if greatest((v->>'calls_pct')::int, (v->>'presence_pct_1')::int, (v->>'presence_pct_2')::int, (v->>'presence_pct_3')::int,
              (v->>'eval_low_pct')::int, (v->>'eval_high_pct')::int) > 50 then raise exception 'Percentual acima de 50%% não é aceito.' using errcode = '22023'; end if;
  if (v->>'subs_limit')::int < 1 or (v->>'eval_min_responses')::int < 1 or (v->>'call_grace_min')::int > 180 then
    raise exception 'Confira o limite de substituições, o mínimo de respostas e o prazo da chamada.' using errcode = '22023';
  end if;
  insert into public.v2_bonus_settings(singleton, settings, updated_at, updated_by) values (true, v, now(), auth.uid())
    on conflict (singleton) do update set settings = excluded.settings, updated_at = now(), updated_by = auth.uid();
  return v;
end $$;

-- ─── 8. Permissões ───────────────────────────────────────────────────────────
revoke all on function private.bonus_redact(jsonb), private.bonus_defaults(), private.bonus_settings(), private.v2_stamp_call_time(), private.eval_window(),
  private.eval_eligible(uuid, date), private.v2_coach_bonus(uuid, date) from public, anon, authenticated;
revoke all on function public.manager_call_device_time(uuid, date, timestamptz), public.my_eval_status(), public.eval_submit(uuid, int, int, int, text),
  public.coach_bonus(uuid, date), public.manager_my_bonus(date), public.bonus_settings_get(), public.bonus_settings_save(jsonb) from public, anon;
grant execute on function public.manager_call_device_time(uuid, date, timestamptz), public.my_eval_status(), public.eval_submit(uuid, int, int, int, text),
  public.coach_bonus(uuid, date), public.manager_my_bonus(date), public.bonus_settings_get(), public.bonus_settings_save(jsonb) to authenticated;

commit;
