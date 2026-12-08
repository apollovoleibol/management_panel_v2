-- 086 · A Avaliação Mensal começa em fevereiro de 2027 (os treinos de janeiro só iniciam no dia 16).
--   Novo parâmetro eval_first_month (padrão 2027-02-01). Antes dele: a avaliação não abre na Área do Atleta,
--   não há avaliação para o técnico e o critério fica de fora do bônus (chamadas e presença continuam valendo).
begin;

create or replace function private.bonus_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'effective_from', '2027-01-01',
    'calls_pct', 5, 'call_grace_min', 30,
    'presence_threshold', 75, 'presence_pct_1', 5, 'presence_pct_2', 7, 'presence_pct_3', 10,
    'eval_low_from', 70, 'eval_high_above', 80, 'eval_low_pct', 2, 'eval_high_pct', 5,
    'eval_open_day', 20, 'eval_min_responses', 3, 'eval_first_month', '2027-02-01',
    'subs_limit', 2)
$$;

create or replace function private.eval_window() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_today date := private.v2_today(); v_start date := date_trunc('month', private.v2_today())::date;
  v_first date := (private.bonus_settings()->>'eval_first_month')::date; v_last date; v_open int := (private.bonus_settings()->>'eval_open_day')::int;
begin
  v_last := (v_start + interval '1 month' - interval '1 day')::date;
  return jsonb_build_object('month', v_start, 'opens_on', v_start + (v_open - 1), 'closes_on', v_last,
    'enabled', v_start >= v_first, 'first_month', v_first,
    'open', v_start >= v_first and v_today >= v_start + (v_open - 1), 'days_left', v_last - v_today, 'today', v_today);
end $$;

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
  where (v_w->>'enabled')::boolean and a.is_active is true and private.v2_portal_link(a.id) and private.eval_eligible(a.id, v_month)
    and exists (select 1 from public.team_coaches tc where tc.team_id = t.id);
  return v_w || jsonb_build_object('items', v_list);
end $$;

create or replace function public.eval_submit(p_athlete uuid, p_prof int, p_quality int, p_comm int, p_comment text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_w jsonb := private.eval_window(); v_month date := (v_w->>'month')::date; v_team uuid; v_c text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  if not private.v2_portal_link(p_athlete) then raise exception 'Atleta não encontrado na sua conta.' using errcode = '42501'; end if;
  if (v_w->>'enabled')::boolean is not true then raise exception 'A Avaliação Mensal começa em %.', to_char((v_w->>'first_month')::date, 'MM/YYYY') using errcode = 'P0001'; end if;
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
  v_eval_on boolean := v_start >= (s->>'eval_first_month')::date;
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
  e_status := case when not v_eval_on then 'off' when e_n < (s->>'eval_min_responses')::int then 'insufficient' else 'ok' end;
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
      'eval_min_responses', s->'eval_min_responses', 'eval_first_month', s->'eval_first_month', 'eval_open_day', s->'eval_open_day', 'subs_limit', s->'subs_limit'),
    'calls', jsonb_build_object('expected', c_exp, 'on_time', c_ok, 'late', c_late, 'missing', c_miss, 'unverified', c_unv, 'pending', c_pend,
      'met', c_met, 'pct', c_pct, 'items', c_list),
    'presence', jsonb_build_object('percent', p_pc, 'present', p_pres, 'absent', p_abs, 'teams', p_teams, 'tier_pct', p_tier,
      'met', p_met, 'pct', p_pct, 'per_team', p_list),
    'evaluation', jsonb_build_object('score', e_score, 'responses', e_n, 'status', e_status, 'met', e_met, 'pct', e_pct, 'per_team', e_list, 'comments', e_comments),
    'substitutions', jsonb_build_object('count', b_n, 'limit', (s->>'subs_limit')::int, 'penalty', b_pen, 'warning', b_warn, 'items', b_list),
    'earned_pct', v_earned, 'final_pct', v_final, 'lost_pct', case when b_pen then v_earned else 0 end,
    'base_cents', v_base, 'bonus_cents', case when v_applies and v_closed then v_cents else 0 end,
    'potential_pct', (s->>'calls_pct')::numeric + (s->>'presence_pct_3')::numeric + case when v_eval_on then (s->>'eval_high_pct')::numeric else 0 end);
end $$;

revoke all on function private.bonus_defaults(), private.eval_window(), private.v2_coach_bonus(uuid, date) from public, anon, authenticated;
revoke all on function public.my_eval_status(), public.eval_submit(uuid, int, int, int, text) from public, anon;
grant execute on function public.my_eval_status(), public.eval_submit(uuid, int, int, int, text) to authenticated;

commit;
