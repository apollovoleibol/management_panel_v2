-- 087 · Ranking mensal dos técnicos, em pontos e com apelidos do voleibol (Manager App).
--   Nada de valor financeiro: a resposta só tem posição, apelido e pontos. O nome real só aparece para quem
--   vê a Folha (administração), nunca para os outros técnicos.
--   Pontos (0 a 100 por critério, mesmos critérios da bonificação):
--     Chamadas  = chamadas no prazo ÷ chamadas já vencidas
--     Presença  = presença média do mês nas equipes do técnico
--     Avaliação = nota da Avaliação Mensal (só com o mínimo de respostas e a partir de fevereiro de 2027)
--   2 ou mais substituições pedidas pelo próprio técnico no mês zeram os pontos, como zeram o bônus.
--   O ranking de um mês já pago usa o resultado congelado; o do mês corrente é provisório e muda a cada chamada.
begin;

-- ─── Apelidos: um por técnico, sorteado uma vez e mantido ────────────────────
create table if not exists public.v2_coach_aliases (
  coach_id uuid primary key references public.profiles(id) on delete cascade,
  alias text not null unique,
  created_at timestamptz not null default now()
);
alter table public.v2_coach_aliases enable row level security;
revoke all on public.v2_coach_aliases from public, anon, authenticated;

create or replace function private.alias_pool() returns text[]
language sql immutable set search_path = '' as $$
  select array['Saque Viagem', 'Cortada Cósmica', 'Largada Ninja', 'Manchete de Aço', 'Toque de Mestre', 'Bloqueio Duplo',
    'Rede Dourada', 'Ace Relâmpago', 'Tie-break', 'Set Point', 'Match Point', 'Rali Infinito', 'Antena Fantasma',
    'Fundo de Quadra', 'Diagonal Perfeita', 'Ponteiro Veloz', 'Oposto Furioso', 'Meio de Rede', 'Líbero Invisível',
    'Viagem ao Fundo do Mar', 'Saque Flutuante', 'Defesa Impossível', 'Saque Surpresa', 'Pipe Surpresa', 'China Veloz',
    'Bola de Segunda', 'Rodízio Perfeito', 'Quadra Quente', 'Side-out', 'Ponto de Ouro', 'Redinha', 'Peixinho',
    'Mergulho Heroico', 'Meia Bola', 'Bola de Ouro', 'Tempo Técnico', 'Rotação Zero', 'Posição 4', 'Posição 2',
    'Posição 6', 'Giro Final', 'Jogada Ensaiada', 'Placar Virado', 'Virada Épica', 'Bloqueio Triplo', 'Cortada de Fundo']
$$;

create or replace function private.coach_alias(p_coach uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v_a text; v_pool text[] := private.alias_pool(); v_free text[];
begin
  select a.alias into v_a from public.v2_coach_aliases a where a.coach_id = p_coach;
  if v_a is not null then return v_a; end if;
  perform pg_advisory_xact_lock(87087);
  select a.alias into v_a from public.v2_coach_aliases a where a.coach_id = p_coach;
  if v_a is not null then return v_a; end if;
  select array_agg(x) into v_free from unnest(v_pool) x where x not in (select alias from public.v2_coach_aliases);
  if v_free is null or cardinality(v_free) = 0 then
    v_a := v_pool[1 + floor(random() * cardinality(v_pool))::int] || ' ' || ((select count(*) from public.v2_coach_aliases) + 1);
  else
    v_a := v_free[1 + floor(random() * cardinality(v_free))::int];
  end if;
  insert into public.v2_coach_aliases(coach_id, alias) values (p_coach, v_a);
  return v_a;
end $$;

-- ─── Pontos de um técnico no mês, a partir do resultado da bonificação ───────
create or replace function private.rank_points(b jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare v_exp int := coalesce((b->'calls'->>'expected')::int, 0); v_ok int := coalesce((b->'calls'->>'on_time')::int, 0);
  v_c int; v_p int; v_e int; v_pen boolean := coalesce((b->'substitutions'->>'penalty')::boolean, false);
  v_eval_on boolean := coalesce(b->'evaluation'->>'status', 'off') <> 'off';
begin
  v_c := case when v_exp > 0 then round(100.0 * v_ok / v_exp)::int else 0 end;
  v_p := coalesce(round((b->'presence'->>'percent')::numeric)::int, 0);
  v_e := case when b->'evaluation'->>'status' = 'ok' then coalesce(round((b->'evaluation'->>'score')::numeric)::int, 0) else 0 end;
  return jsonb_build_object('calls', v_c, 'presence', v_p, 'evaluation', v_e, 'eval_on', v_eval_on, 'penalty', v_pen,
    'total', case when v_pen then 0 else v_c + v_p + v_e end, 'max', case when v_eval_on then 300 else 200 end);
end $$;

-- ─── O ranking ───────────────────────────────────────────────────────────────
-- p_as: só a administração; mostra o ranking como o técnico indicado o vê (simulação no Manager App).
create or replace function public.manager_bonus_ranking(p_month date, p_as uuid default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_role text := private.v2_role();
  v_me uuid; v_admin boolean; v_start date; v_all jsonb := '[]'::jsonb; v_applies boolean := false; v_closed boolean := false;
  c record; b jsonb; pts jsonb; v_list jsonb; v_mine jsonb;
begin
  if v_uid is null or coalesce(v_role, '') not in ('coach', 'admin') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if p_month is null then raise exception 'Mês inválido.' using errcode = 'P0001'; end if;
  v_start := date_trunc('month', p_month)::date;
  v_me := case when p_as is not null and v_role = 'admin' then p_as else v_uid end;
  v_admin := p_as is null and private.v2_can('payments', 'view');

  for c in select distinct tc.coach_id, p.full_name from public.team_coaches tc
      join public.teams t on t.id = tc.team_id and t.is_active is true
      join public.profiles p on p.id = tc.coach_id and p.is_active is true loop
    b := private.v2_coach_bonus(c.coach_id, v_start);
    v_applies := (b->>'applies')::boolean; v_closed := (b->>'closed')::boolean;
    exit when not v_applies;
    pts := private.rank_points(b);
    v_all := v_all || jsonb_build_array(jsonb_build_object('coach', c.coach_id, 'alias', private.coach_alias(c.coach_id), 'nm', c.full_name, 'pts', pts));
  end loop;
  if not v_applies then return jsonb_build_object('month', to_char(v_start, 'YYYY-MM'), 'applies', false, 'ranking', '[]'::jsonb); end if;

  select coalesce(jsonb_agg(jsonb_build_object('rank', r.rk, 'alias', r.alias, 'points', r.total, 'me', r.coach = v_me)
      || case when v_admin then jsonb_build_object('name', r.nm) else '{}'::jsonb end order by r.rk, r.alias), '[]'::jsonb)
  into v_list
  from (select x.coach, x.alias, x.nm, (x.pts->>'total')::int as total, rank() over (order by (x.pts->>'total')::int desc) as rk
        from jsonb_to_recordset(v_all) as x(coach uuid, alias text, nm text, pts jsonb)) r;

  select jsonb_build_object('alias', e->>'alias', 'rank', (select (l->>'rank')::int from jsonb_array_elements(v_list) l where (l->>'me')::boolean limit 1),
      'points', e->'pts'->'total', 'calls', e->'pts'->'calls', 'presence', e->'pts'->'presence', 'evaluation', e->'pts'->'evaluation',
      'eval_on', e->'pts'->'eval_on', 'penalty', e->'pts'->'penalty', 'max', e->'pts'->'max')
  into v_mine from jsonb_array_elements(v_all) e where (e->>'coach')::uuid = v_me limit 1;

  return jsonb_build_object('month', to_char(v_start, 'YYYY-MM'), 'applies', true, 'closed', v_closed, 'count', jsonb_array_length(v_list),
    'ranking', v_list, 'me', v_mine);
end $$;

-- Correção de acesso: com perfil sem papel (ex.: responsável logado) a comparação dava nulo e a checagem passava.
create or replace function public.coach_bonus(p_coach uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_month is null then raise exception 'Mês inválido.' using errcode = 'P0001'; end if;
  if not (coalesce((select auth.uid()) = p_coach and private.v2_role() in ('coach', 'admin'), false) or coalesce(private.v2_can('payments', 'view'), false)) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if private.v2_can('payments', 'view') then return private.v2_coach_bonus(p_coach, p_month); end if;
  return private.bonus_redact(private.v2_coach_bonus(p_coach, p_month));
end $$;

create or replace function public.manager_my_bonus(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_hist jsonb; v_streak int := 0; r record;
begin
  if v_uid is null or coalesce(private.v2_role(), '') not in ('coach', 'admin') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('month', to_char(z.month, 'YYYY-MM'), 'final_pct', (z.snapshot->>'final_pct')::numeric,
      'lost_pct', (z.snapshot->>'lost_pct')::numeric, 'bonus_cents', z.bonus_cents) order by z.month desc), '[]'::jsonb)
    into v_hist from (select * from public.v2_coach_bonus_snapshots where coach_id = v_uid order by month desc limit 6) z;
  for r in select z.snapshot, z.month from public.v2_coach_bonus_snapshots z where z.coach_id = v_uid order by z.month desc loop
    exit when coalesce((r.snapshot->>'final_pct')::numeric, 0) <= 0; v_streak := v_streak + 1;
  end loop;
  return jsonb_build_object('bonus', private.bonus_redact(private.v2_coach_bonus(v_uid, p_month)), 'history', v_hist, 'streak', v_streak,
    'window', private.eval_window());
end $$;

revoke all on function private.alias_pool(), private.coach_alias(uuid), private.rank_points(jsonb) from public, anon, authenticated;
revoke all on function public.manager_bonus_ranking(date, uuid) from public, anon;
grant execute on function public.manager_bonus_ranking(date, uuid) to authenticated;

commit;
