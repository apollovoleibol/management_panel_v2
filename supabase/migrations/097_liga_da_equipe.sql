-- 097 · Liga da Equipe (ranking dos atletas no app Atleta Apollo e no Manager App)
--
-- Decidido com o usuário em 09/12/2026:
--   * ranking sempre dentro da equipe; zera todo mês ("Atleta do Mês") e acumula na temporada;
--   * começa em 01/02/2027 (v2_league_settings.effective_from), junto da bonificação dos técnicos; antes disso o app
--     mostra uma prévia rotulada, que não vale;
--   * nomes como "Ana C."; o atleta vê só o top 5 e a própria posição (ninguém vê quem está em último);
--   * técnicos veem a lista da equipe só com posição e total, nunca a composição dos pontos (a Avaliação Mensal é anônima
--     para o técnico: "+20 por responder" e "×1,2 por comentar" entregariam quem comentou).
--
-- Tudo é calculado na leitura (sem pontos gravados, sem cron): nada pode ficar defasado.
--
-- Regras (pontos inteiros):
--   treino presente ........ 1 ponto a cada 10 min (duração do registro; sem ela, a do treino agendado, a da grade, ou 75)
--   treino extra ........... × 1,5 (dia com v2_training_changes kind 'extra' da equipe do treino)
--   sequência .............. 3 seguidos × 1,1 · 6 × 1,25 · 10 × 1,5; ausência justificada só pausa, falta sem aviso zera
--   Voz da equipe .......... × 1,2 nos treinos dos 14 dias após comentar (30+ letras) na Avaliação Mensal
--   multiplicador total .... produto dos três, com teto × 2 (só sobre os pontos de treino)
--   ✓ confirmado e veio .... +2   · ✓ confirmado e faltou sem avisar: −5 (no lugar do −3)
--   falta sem aviso ........ −3   · total do mês nunca fica abaixo de 0
--   mês perfeito / forte ... +40 (100%) / +20 (90%+), com 4+ treinos da própria equipe, só em mês fechado
--   virada ................. +15 se a presença subir 15 pontos percentuais sobre o mês anterior (4+ treinos nos dois)
--   semana cheia ........... +10 com todos os treinos da semana (2+), só em semana fechada
--   convocado .............. +15 por evento (vários jogos no mesmo dia contam uma vez)
--   disponibilidade ........ +5 por evento, se respondida até 48 h antes do primeiro jogo
--   vitória ................ +5 por jogo vencido, para os convocados do evento · MVP: +30 por jogo
--   Avaliação Mensal ....... +20 por mês respondido
--   avisos no celular ...... +10 uma vez · ficha de saúde: +10 por semestre · cadastro completo: +10 uma vez
begin;

create table if not exists public.v2_league_settings (
  id boolean primary key default true check (id),
  effective_from date not null default date '2027-02-01',
  updated_at timestamptz not null default now()
);
insert into public.v2_league_settings (id) values (true) on conflict (id) do nothing;
alter table public.v2_league_settings enable row level security;
drop policy if exists v2_league_settings_read on public.v2_league_settings;
create policy v2_league_settings_read on public.v2_league_settings for select to authenticated using (true);
drop policy if exists v2_league_settings_admin on public.v2_league_settings;
create policy v2_league_settings_admin on public.v2_league_settings for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create or replace function private.league_start() returns date
language sql stable security definer set search_path = '' as $$
  select coalesce((select effective_from from public.v2_league_settings where id), date '2027-02-01');
$$;

create or replace function private.league_today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Sao_Paulo')::date;
$$;

-- "Ana Clara Oliveira" → "Ana O."
create or replace function private.league_name(p_name text) returns text
language sql immutable set search_path = '' as $$
  select private.portal_first(p_name) || coalesce(' ' || upper(left(nullif(w[array_length(w, 1)], w[1]), 1)) || '.', '')
    from (select regexp_split_to_array(btrim(coalesce(p_name, '')), '\s+') w) x;
$$;

-- Presenças, faltas e justificadas dos atletas, com a duração do treino e se era treino extra
create or replace function private.league_trainings(p_athletes uuid[], p_from date, p_to date)
returns table(athlete_id uuid, day date, at timestamptz, status text, team_id uuid, mins int, extra boolean)
language sql stable security definer set search_path = '' as $$
  select a.athlete_id, (l.started_at at time zone 'America/Sao_Paulo')::date, l.started_at, a.status, a.team_id,
    least(180, greatest(15, coalesce(nullif(l.duration_minutes, 0), nullif(ts.duration_min, 0),
      (select (extract(epoch from ((s->>'end')::time - (s->>'start')::time)) / 60)::int
         from public.teams t, jsonb_array_elements(case when jsonb_typeof(t.training_schedule) = 'array' then t.training_schedule else '[]'::jsonb end) s
        where t.id = l.team_id and (s->>'day')::int = extract(dow from (l.started_at at time zone 'America/Sao_Paulo'))::int
          and s->>'start' is not null and s->>'end' is not null
        limit 1),
      75)))::int,
    exists (select 1 from public.v2_training_changes x where x.team_id = l.team_id and x.kind = 'extra'
             and x.training_date = (l.started_at at time zone 'America/Sao_Paulo')::date)
  from public.attendance a
  join public.training_logs l on l.id = a.log_id
  left join public.training_sessions ts on ts.id = l.session_id
  where a.athlete_id = any(p_athletes)
    and l.started_at >= (p_from::timestamp at time zone 'America/Sao_Paulo')
    and l.started_at < ((p_to + 1)::timestamp at time zone 'America/Sao_Paulo');
$$;

-- Extrato de pontos: uma linha por fato, de p_from a p_to (datas de Brasília)
-- p_eval = false tira o que vem da Avaliação Mensal (+20 e Voz da equipe ×1,2): é a versão para o técnico, que não
-- pode deduzir pelos totais quem respondeu ou comentou (a avaliação é anônima para ele)
create or replace function private.league_ledger(p_athletes uuid[], p_from date, p_to date, p_eval boolean default true)
returns table(athlete_id uuid, day date, source text, label text, points int, streak int)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_start date := private.league_start();
  v_today date := private.league_today();
  -- a sequência vem do histórico: desde o início da liga, ou 60 dias antes na prévia
  v_hist date := case when p_from >= v_start then v_start else p_from - 60 end;
  v_end date := least(p_to, v_today);
  r record; v_prev uuid; v_streak int := 0; v_mult numeric; v_voice boolean; v_promised boolean; v_day date;
begin
  if p_to < p_from then return; end if;

  for r in select * from private.league_trainings(p_athletes, v_hist, v_end) t order by t.athlete_id, t.at loop
    if v_prev is distinct from r.athlete_id then v_prev := r.athlete_id; v_streak := 0; end if;
    v_promised := exists (select 1 from public.v2_portal_notices n
                           where n.athlete_id = r.athlete_id and n.kind = 'presence' and n.subject_date = r.day);
    athlete_id := r.athlete_id; day := r.day;
    if r.status = 'present' then
      v_streak := v_streak + 1;
      v_voice := p_eval and exists (select 1 from public.v2_coach_evals e
                          where e.athlete_id = r.athlete_id and length(btrim(coalesce(e.comment, ''))) >= 30
                            and r.day between (e.created_at at time zone 'America/Sao_Paulo')::date
                                          and (e.created_at at time zone 'America/Sao_Paulo')::date + 13);
      v_mult := least(2.0, (case when r.extra then 1.5 else 1 end)
                 * (case when v_streak >= 10 then 1.5 when v_streak >= 6 then 1.25 when v_streak >= 3 then 1.1 else 1 end)
                 * (case when v_voice then 1.2 else 1 end));
      if r.day >= p_from then
        streak := v_streak;
        source := case when r.extra then 'extra' else 'treino' end;
        label := case when r.extra then 'Treino extra' else 'Treino' end || ' · ' || r.mins || ' min'
                 || case when v_mult > 1 then ' · ×' || replace(rtrim(rtrim(to_char(v_mult, 'FM0.00'), '0'), '.'), '.', ',') else '' end;
        points := round(r.mins / 10.0 * v_mult)::int;
        return next;
        if v_promised then source := 'palavra'; label := 'Confirmou ✓ e veio'; points := 2; return next; end if;
      end if;
    elsif r.status = 'absent' then
      v_streak := 0;
      if r.day >= p_from then
        streak := 0;
        source := case when v_promised then 'palavra_quebrada' else 'falta' end;
        label := case when v_promised then 'Confirmou ✓ e faltou sem avisar' else 'Falta sem aviso' end;
        points := case when v_promised then -5 else -3 end;
        return next;
      end if;
    elsif r.day >= p_from then
      -- justificada: congela a sequência, sem pontos
      streak := v_streak; source := 'justificada'; label := 'Ausência justificada'; points := 0; return next;
    end if;
  end loop;

  streak := null;

  -- Constância do mês (só meses fechados) e virada sobre o mês anterior; conta só treinos da equipe atual
  for r in
    with t as (
      select t.athlete_id, date_trunc('month', t.day)::date mo, count(*) n, count(*) filter (where t.status = 'present') p
        from private.league_trainings(p_athletes, (date_trunc('month', p_from) - interval '1 month')::date, v_end) t
        join public.athletes ath on ath.id = t.athlete_id and ath.team_id = t.team_id
       group by 1, 2)
    select c.athlete_id, c.mo, c.n, c.p, pv.n pn, pv.p pp, (c.mo + interval '1 month' - interval '1 day')::date last_day
      from t c left join t pv on pv.athlete_id = c.athlete_id and pv.mo = (c.mo - interval '1 month')::date
  loop
    if r.last_day between p_from and least(p_to, v_today - 1) and r.n >= 4 then
      athlete_id := r.athlete_id; day := r.last_day;
      if r.p = r.n then source := 'mes_perfeito'; label := 'Mês perfeito: ' || r.p || ' de ' || r.n || ' treinos'; points := 40; return next;
      elsif r.p >= 0.9 * r.n then source := 'mes_forte'; label := 'Mês forte: ' || r.p || ' de ' || r.n || ' treinos'; points := 20; return next;
      end if;
      if r.pn >= 4 and r.p::numeric / r.n - r.pp::numeric / r.pn >= 0.15 then
        source := 'virada'; label := 'Virada: presença de ' || round(100.0 * r.pp / r.pn) || '% para ' || round(100.0 * r.p / r.n) || '%';
        points := 15; return next;
      end if;
    end if;
  end loop;

  -- Semana cheia (semanas fechadas, de segunda a domingo)
  for r in
    select t.athlete_id, date_trunc('week', t.day)::date wk, count(*) n, count(*) filter (where t.status = 'present') p
      from private.league_trainings(p_athletes, p_from - 6, v_end) t
      join public.athletes ath on ath.id = t.athlete_id and ath.team_id = t.team_id
     group by 1, 2
  loop
    if r.n >= 2 and r.p = r.n and r.wk + 6 between p_from and least(p_to, v_today - 1) then
      athlete_id := r.athlete_id; day := r.wk + 6; source := 'semana_cheia';
      label := 'Semana cheia: ' || r.n || ' de ' || r.n || ' treinos'; points := 10; return next;
    end if;
  end loop;

  -- Convocação: uma vez por evento (equipe, dia e nome), na data em que foi convocado
  for r in
    select k.athlete_id, min(k.called_at) at, min(c.name) nm
      from public.v2_competition_callups k join public.competitions c on c.id = k.competition_id
     where k.athlete_id = any(p_athletes)
     group by k.athlete_id, private.portal_comp_key(c.team_id, c.scheduled_at, c.name)
  loop
    v_day := (r.at at time zone 'America/Sao_Paulo')::date;
    if v_day between p_from and v_end then
      athlete_id := r.athlete_id; day := v_day; source := 'convocado'; label := 'Convocação · ' || btrim(r.nm); points := 15; return next;
    end if;
  end loop;

  -- Disponibilidade respondida até 48 h antes do primeiro jogo do evento (qualquer resposta vale)
  for r in
    with g as (
      select c.id, private.portal_comp_key(c.team_id, c.scheduled_at, c.name) gk, c.name, c.scheduled_at from public.competitions c),
    gf as (select gk, min(scheduled_at) first_at, min(name) nm from g group by gk)
    select n.athlete_id, gf.nm, gf.first_at, min(n.created_at) answered
      from public.v2_portal_notices n join g on g.id::text = n.value->>'competitionId' join gf on gf.gk = g.gk
     where n.kind = 'event_response' and n.athlete_id = any(p_athletes)
     group by n.athlete_id, gf.gk, gf.nm, gf.first_at
  loop
    v_day := (r.answered at time zone 'America/Sao_Paulo')::date;
    if r.answered <= r.first_at - interval '48 hours' and v_day between p_from and v_end then
      athlete_id := r.athlete_id; day := v_day; source := 'disponibilidade'; label := 'Disponibilidade respondida · ' || btrim(r.nm);
      points := 5; return next;
    end if;
  end loop;

  -- Vitória (+5 por jogo, para quem foi convocado ao evento) e MVP (+30 por jogo)
  for r in
    select distinct k.athlete_id, c.id, c.name, c.opponent, (c.scheduled_at at time zone 'America/Sao_Paulo')::date d
      from public.competition_results res
      join public.competitions c on c.id = res.competition_id
      join public.competitions c2 on c2.team_id = c.team_id
       and private.portal_comp_key(c2.team_id, c2.scheduled_at, c2.name) = private.portal_comp_key(c.team_id, c.scheduled_at, c.name)
      join public.v2_competition_callups k on k.competition_id = c2.id and k.athlete_id = any(p_athletes)
     where res.outcome = 'win'
  loop
    if r.d between p_from and v_end then
      athlete_id := r.athlete_id; day := r.d; source := 'vitoria';
      label := 'Vitória · ' || btrim(r.name) || coalesce(' vs ' || nullif(btrim(r.opponent), ''), ''); points := 5; return next;
    end if;
  end loop;
  for r in
    select res.mvp_athlete_id aid, c.name, (c.scheduled_at at time zone 'America/Sao_Paulo')::date d
      from public.competition_results res join public.competitions c on c.id = res.competition_id
     where res.mvp_athlete_id = any(p_athletes)
  loop
    if r.d between p_from and v_end then
      athlete_id := r.aid; day := r.d; source := 'mvp'; label := 'MVP · ' || btrim(r.name); points := 30; return next;
    end if;
  end loop;

  -- Avaliação Mensal respondida (+20 por mês, não por técnico); fora da versão do técnico
  for r in
    select e.athlete_id, e.month, min(e.created_at) at from public.v2_coach_evals e
     where p_eval and e.athlete_id = any(p_athletes) group by 1, 2
  loop
    v_day := (r.at at time zone 'America/Sao_Paulo')::date;
    if v_day between p_from and v_end then
      athlete_id := r.athlete_id; day := v_day; source := 'avaliacao'; label := 'Avaliação Mensal respondida'; points := 20; return next;
    end if;
  end loop;

  -- Ficha de saúde atualizada (+10 por semestre)
  for r in
    select n.athlete_id, min(n.created_at) at from public.v2_portal_notices n
     where n.kind = 'health_update' and n.athlete_id = any(p_athletes)
     group by n.athlete_id, extract(year from n.created_at at time zone 'America/Sao_Paulo'),
              (extract(month from n.created_at at time zone 'America/Sao_Paulo') > 6)
  loop
    v_day := (r.at at time zone 'America/Sao_Paulo')::date;
    if v_day between p_from and v_end then
      athlete_id := r.athlete_id; day := v_day; source := 'saude'; label := 'Ficha de saúde atualizada'; points := 10; return next;
    end if;
  end loop;

  -- Avisos no celular ativados (+10 uma vez; quem ativou antes do início da liga ganha no primeiro dia dela)
  for r in
    select x.id aid, min(s.created_at) at
      from unnest(p_athletes) x(id)
      cross join lateral private.portal_recipients(x.id) u(user_id)
      join public.v2_portal_push_subscriptions s on s.user_id = u.user_id
     group by x.id
  loop
    v_day := (r.at at time zone 'America/Sao_Paulo')::date;
    if p_from >= v_start and v_day < v_start then v_day := v_start; end if;
    if v_day between p_from and v_end then
      athlete_id := r.aid; day := v_day; source := 'avisos'; label := 'Avisos no celular ativados'; points := 10; return next;
    end if;
  end loop;

  -- Cadastro completo (+10 uma vez): nascimento, CPF, endereço, contato de emergência e um telefone.
  -- Sem data de quando ficou completo: conta no início da liga (ou na entrada do atleta); na prévia, no mês mostrado.
  for r in
    select a.id, a.joined_at from public.athletes a
     where a.id = any(p_athletes) and a.birth_date is not null
       and nullif(btrim(coalesce(a.cpf, '')), '') is not null
       and nullif(btrim(coalesce(a.address::text, '')), '') is not null
       and nullif(btrim(coalesce(a.emergency_contact::text, '')), '') is not null
       and nullif(btrim(coalesce(a.phone, a.parent_phone, '')), '') is not null
  loop
    v_day := case when p_from >= v_start then greatest(v_start, coalesce(r.joined_at::date, v_start)) else p_from end;
    if v_day between p_from and v_end then
      athlete_id := r.id; day := v_day; source := 'cadastro'; label := 'Cadastro completo'; points := 10; return next;
    end if;
  end loop;
end $$;

-- Totais e posição de cada atleta da equipe (empate divide a posição); nunca abaixo de 0
create or replace function private.league_table(p_roster uuid[], p_from date, p_to date, p_eval boolean default true)
returns table(athlete_id uuid, full_name text, points int, pos int)
language sql stable security definer set search_path = '' as $$
  with led as (select l.athlete_id, sum(l.points) s from private.league_ledger(p_roster, p_from, p_to, p_eval) l group by 1),
  tot as (select a.id, a.full_name, greatest(0, coalesce(led.s, 0))::int pts
            from public.athletes a left join led on led.athlete_id = a.id where a.id = any(p_roster))
  select id, full_name, pts, (rank() over (order by pts desc))::int from tot;
$$;

-- Elenco da equipe: atletas ativos
create or replace function private.league_roster(p_team uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(id), '{}') from public.athletes where team_id = p_team and is_active;
$$;

-- Medalhas: coleção permanente, a partir de todo o histórico
create or replace function private.league_medals(p_athlete uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.league_today(); v_start date := private.league_start();
  r record; s int := 0; v_max int := 0; v_min int := 0; v_mvp int; v_voz int; v_pal int; v_vir boolean := false; v_saldo int; v_ace int;
  v_team uuid; v_roster uuid[]; v_mes int := 0; m date;
begin
  for r in select t.status, t.mins, t.day from private.league_trainings(array[p_athlete], date '2000-01-01', v_today) t order by t.at loop
    if r.status = 'present' then s := s + 1; v_min := v_min + r.mins; v_max := greatest(v_max, s);
    elsif r.status = 'absent' then s := 0; end if;
  end loop;
  select count(*) into v_mvp from public.competition_results where mvp_athlete_id = p_athlete;
  select count(distinct month) into v_voz from public.v2_coach_evals where athlete_id = p_athlete and length(btrim(coalesce(comment, ''))) >= 30;
  select count(*) into v_pal from public.v2_portal_notices n
   where n.athlete_id = p_athlete and n.kind = 'presence'
     and exists (select 1 from private.league_trainings(array[p_athlete], n.subject_date, n.subject_date) t where t.status = 'present');
  select exists (
    with t as (select date_trunc('month', t.day) mo, count(*) n, count(*) filter (where t.status = 'present') p
                 from private.league_trainings(array[p_athlete], date '2000-01-01', v_today) t
                 join public.athletes ath on ath.id = t.athlete_id and ath.team_id = t.team_id
                where t.day < date_trunc('month', v_today) group by 1)
    select 1 from t c join t pv on pv.mo = c.mo - interval '1 month'
     where c.n >= 4 and pv.n >= 4 and c.p::numeric / c.n - pv.p::numeric / pv.n >= 0.15) into v_vir;
  -- Scout por partida: saldo = pontos feitos (ataque, bloqueio, ace) − erros cometidos (ataque bloqueado, erro de saque,
  -- de recepção e erro geral); "Saldo positivo" com +3 ou mais numa partida; "Ace" com 2 aces ou mais numa partida
  select count(*) filter (where x.feitos - x.erros >= 3), count(*) filter (where x.aces >= 2) into v_saldo, v_ace
    from (select ms.id,
                 count(*) filter (where p->>'action' in ('attack_point', 'block_point', 'serve_point')) feitos,
                 count(*) filter (where p->>'action' in ('attack_blocked', 'serve_error', 'reception_error', 'generic_error')) erros,
                 count(*) filter (where p->>'action' = 'serve_point') aces
            from public.match_scouts ms, jsonb_array_elements(coalesce(ms.plays, '[]'::jsonb)) p
           where p->>'athleteId' = p_athlete::text group by ms.id) x;
  -- Atleta do Mês: 1º lugar da equipe em mês fechado da liga
  select team_id into v_team from public.athletes where id = p_athlete;
  v_roster := private.league_roster(v_team);
  m := v_start;
  while (m + interval '1 month')::date <= v_today loop
    if exists (select 1 from private.league_table(v_roster, m, (m + interval '1 month' - interval '1 day')::date) t
                where t.athlete_id = p_athlete and t.pos = 1 and t.points > 0) then v_mes := v_mes + 1; end if;
    m := (m + interval '1 month')::date;
  end loop;

  return jsonb_build_array(
    jsonb_build_object('code', 'atleta_mes', 'title', 'Atleta do Mês', 'desc', '1º lugar da equipe num mês', 'got', v_mes > 0, 'count', v_mes, 'progress', null),
    jsonb_build_object('code', 'imparavel', 'title', 'Imparável', 'desc', '20 treinos seguidos', 'got', v_max >= 20, 'progress', least(v_max, 20) || '/20'),
    jsonb_build_object('code', 'mil_minutos', 'title', 'Mil minutos', 'desc', '1.000 minutos de quadra', 'got', v_min >= 1000, 'progress', least(v_min, 1000) || '/1000'),
    jsonb_build_object('code', 'cem_horas', 'title', '100 horas', 'desc', '100 horas de quadra', 'got', v_min >= 6000, 'progress', least(v_min / 60, 100) || '/100 h'),
    jsonb_build_object('code', 'mvp', 'title', 'MVP', 'desc', 'Melhor da partida', 'got', v_mvp > 0, 'count', v_mvp, 'progress', null),
    jsonb_build_object('code', 'voz', 'title', 'Voz da equipe', 'desc', 'Comentou em 3 Avaliações Mensais', 'got', v_voz >= 3, 'progress', least(v_voz, 3) || '/3'),
    jsonb_build_object('code', 'palavra', 'title', 'Palavra cumprida', 'desc', '10 presenças confirmadas e cumpridas', 'got', v_pal >= 10, 'progress', least(v_pal, 10) || '/10'),
    jsonb_build_object('code', 'virada', 'title', 'Virada', 'desc', 'Subiu 15 pontos de presença de um mês para o outro', 'got', v_vir, 'progress', null),
    jsonb_build_object('code', 'saldo', 'title', 'Saldo positivo', 'desc', 'Saldo de +3 ou mais numa partida (pontos feitos menos erros)', 'got', v_saldo > 0, 'count', v_saldo, 'progress', null),
    jsonb_build_object('code', 'ace', 'title', 'Ace', 'desc', '2 aces ou mais numa partida', 'got', v_ace > 0, 'count', v_ace, 'progress', null));
end $$;

-- App Atleta Apollo: liga do atleta (só o top 5 e a própria linha; a composição dos pontos só do próprio atleta)
create or replace function public.my_league(p_athlete uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_start date := private.league_start(); v_today date := private.league_today();
  v_m date := date_trunc('month', private.league_today())::date;
  v_prev date := (date_trunc('month', private.league_today()) - interval '1 month')::date;
  v_team uuid; v_team_name text; v_roster uuid[]; v_preview boolean;
  v_month jsonb; v_season jsonb := null; v_last jsonb; v_me jsonb; v_streak int; v_voice date; v_n int; v_p int;
begin
  if p_athlete is null or not private.v2_portal_link(p_athlete) then raise exception 'Sem acesso a este atleta'; end if;
  select a.team_id, t.name into v_team, v_team_name from public.athletes a left join public.teams t on t.id = a.team_id where a.id = p_athlete;
  if v_team is null then return null; end if;
  v_roster := private.league_roster(v_team);
  if not (p_athlete = any(v_roster)) then v_roster := v_roster || p_athlete; end if;
  v_preview := v_today < v_start;

  -- Mês atual
  with t as (select * from private.league_table(v_roster, v_m, v_today))
  select jsonb_build_object(
    'top', coalesce((select jsonb_agg(jsonb_build_object('pos', x.pos, 'name', private.league_name(x.full_name), 'points', x.points, 'me', x.athlete_id = p_athlete) order by x.pos, x.full_name)
                       from (select * from t where t.points > 0 order by t.pos, t.full_name limit 5) x), '[]'::jsonb),
    'me', (select jsonb_build_object('pos', t.pos, 'points', t.points) from t where t.athlete_id = p_athlete),
    'of', (select count(*) from t))
  into v_month;

  -- Composição dos pontos do mês e últimos fatos (só do próprio atleta)
  select jsonb_build_object(
    'parts', coalesce((select jsonb_agg(jsonb_build_object('source', source, 'points', pts, 'count', n) order by pts desc)
                         from (select l.source, sum(l.points)::int pts, count(*)::int n from private.league_ledger(array[p_athlete], v_m, v_today) l
                                where l.points <> 0 group by 1) x), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'source', source, 'label', label, 'points', points) order by day desc, points desc)
                         from (select * from private.league_ledger(array[p_athlete], case when v_preview then v_m - 45 else greatest(v_m - 45, v_start) end, v_today) l where l.points <> 0 order by l.day desc, l.points desc limit 15) x), '[]'::jsonb))
  into v_me;

  -- Sequência atual (do histórico) e Voz da equipe ativa
  -- na temporada, a sequência começa no início da liga (a da prévia não conta)
  select l.streak into v_streak from private.league_ledger(array[p_athlete], case when v_preview then v_today - 60 else greatest(v_today - 60, v_start) end, v_today) l
   where l.streak is not null order by l.day desc limit 1;
  select max((e.created_at at time zone 'America/Sao_Paulo')::date + 13) into v_voice from public.v2_coach_evals e
   where e.athlete_id = p_athlete and length(btrim(coalesce(e.comment, ''))) >= 30;
  if v_voice < v_today then v_voice := null; end if;

  -- Presença no mês, só treinos da equipe atual
  select count(*), count(*) filter (where t.status = 'present') into v_n, v_p
    from private.league_trainings(array[p_athlete], v_m, v_today) t where t.team_id = v_team;

  -- Temporada (a partir do início da liga)
  if not v_preview then
    with t as (select * from private.league_table(v_roster, v_start, v_today))
    select jsonb_build_object(
      'top', coalesce((select jsonb_agg(jsonb_build_object('pos', x.pos, 'name', private.league_name(x.full_name), 'points', x.points, 'me', x.athlete_id = p_athlete) order by x.pos, x.full_name)
                         from (select * from t where t.points > 0 order by t.pos, t.full_name limit 5) x), '[]'::jsonb),
      'me', (select jsonb_build_object('pos', t.pos, 'points', t.points) from t where t.athlete_id = p_athlete))
    into v_season;
  end if;

  -- Pódio do mês passado (Atleta do Mês)
  with t as (select * from private.league_table(v_roster, v_prev, v_m - 1))
  select coalesce(jsonb_agg(jsonb_build_object('pos', x.pos, 'name', private.league_name(x.full_name), 'points', x.points, 'me', x.athlete_id = p_athlete) order by x.pos, x.full_name), '[]'::jsonb)
    into v_last from (select * from t where t.points > 0 order by t.pos, t.full_name limit 3) x;

  return jsonb_build_object(
    'preview', v_preview, 'start', v_start, 'month', v_m, 'team', v_team_name,
    'month_rank', v_month, 'season', v_season,
    'last_month', jsonb_build_object('month', v_prev, 'counts', v_prev >= v_start, 'podium', v_last),
    'parts', v_me->'parts', 'recent', v_me->'recent',
    'streak', coalesce(v_streak, 0),
    'mult', case when coalesce(v_streak, 0) >= 10 then 1.5 when v_streak >= 6 then 1.25 when v_streak >= 3 then 1.1 else 1 end,
    'voice_until', v_voice,
    'presence', jsonb_build_object('trainings', v_n, 'present', v_p),
    'medals', private.league_medals(p_athlete));
end $$;
revoke all on function public.my_league(uuid) from public, anon;
grant execute on function public.my_league(uuid) to authenticated;

-- Manager App: ranking da equipe para técnicos e administração (só posição e total, nunca a composição)
create or replace function public.team_league(p_team uuid, p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_start date := private.league_start(); v_today date := private.league_today();
  v_m date := date_trunc('month', coalesce(p_month, private.league_today()))::date; v_end date;
begin
  if not (public.is_admin() or exists (select 1 from public.team_coaches where team_id = p_team and coach_id = (select auth.uid()))) then
    raise exception 'Sem permissão para esta equipe';
  end if;
  v_end := least((v_m + interval '1 month' - interval '1 day')::date, v_today);
  return jsonb_build_object(
    'preview', v_m < date_trunc('month', v_start), 'start', v_start, 'month', v_m, 'closed', v_end < v_today,
    'ranking', coalesce((select jsonb_agg(jsonb_build_object('pos', t.pos, 'athlete_id', t.athlete_id, 'name', t.full_name, 'points', t.points) order by t.pos, t.full_name)
                           from private.league_table(private.league_roster(p_team), v_m, v_end, false) t), '[]'::jsonb),
    'season', case when v_today >= v_start then
      coalesce((select jsonb_agg(jsonb_build_object('pos', t.pos, 'athlete_id', t.athlete_id, 'name', t.full_name, 'points', t.points) order by t.pos, t.full_name)
                  from private.league_table(private.league_roster(p_team), v_start, v_today, false) t), '[]'::jsonb) end);
end $$;
revoke all on function public.team_league(uuid, date) from public, anon;
grant execute on function public.team_league(uuid, date) to authenticated;

commit;
