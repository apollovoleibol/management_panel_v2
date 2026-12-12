-- 119 · Técnico cria competições e adversários ficam salvos (12/12/2026)
--   1. O técnico da equipe passa a poder CRIAR e EDITAR competições e partidas da própria equipe no Manager App.
--      Hoje só a administração grava na tabela (006); o técnico via o botão "+ Nova" apenas ao ser visto como admin.
--      A partida nasce sempre como "próxima"; excluir segue só com a administração. A edição não move a partida para
--      outra equipe que não seja do técnico.
--   2. Adversários: cada nome digitado é guardado uma vez (sem diferença de maiúsculas, acento ou espaço sobrando).
--      Na próxima partida o app sugere os já usados, e o fim do ciclo sabe quantos jogos a equipe teve contra cada um.
begin;

-- ─── 1. Técnico cria e edita competição da própria equipe ────────────────────
drop policy if exists competitions_coach_insert on public.competitions;
create policy competitions_coach_insert on public.competitions
  for insert to authenticated
  with check (
    status = 'upcoming'
    and exists (
      select 1 from public.team_coaches tc
      join public.profiles p on p.id = tc.coach_id
      where tc.team_id = competitions.team_id and tc.coach_id = (select auth.uid()) and p.is_active is true
    )
  );

drop policy if exists competitions_coach_update on public.competitions;
create policy competitions_coach_update on public.competitions
  for update to authenticated
  using (exists (
    select 1 from public.team_coaches tc join public.profiles p on p.id = tc.coach_id
    where tc.team_id = competitions.team_id and tc.coach_id = (select auth.uid()) and p.is_active is true))
  with check (exists (
    select 1 from public.team_coaches tc join public.profiles p on p.id = tc.coach_id
    where tc.team_id = competitions.team_id and tc.coach_id = (select auth.uid()) and p.is_active is true));

-- ─── 2. Adversários ──────────────────────────────────────────────────────────
create table if not exists public.competition_opponents (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text not null unique,
  created_at timestamptz not null default now()
);
alter table public.competition_opponents enable row level security;
revoke all on public.competition_opponents from public, anon, authenticated;

alter table public.competitions add column if not exists opponent_id uuid references public.competition_opponents(id) on delete set null;
create index if not exists competitions_opponent_id on public.competitions(opponent_id) where opponent_id is not null;

-- Chave de comparação: minúsculas, sem acento e com espaços simples
create or replace function private.opponent_key(p_name text) returns text
language sql immutable set search_path = '' as $$
  select translate(lower(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'))),
    'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')
$$;

-- Ao gravar a partida: acha (ou cria) o adversário e usa sempre a grafia que já estava salva
create or replace function private.competitions_set_opponent() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_key text; v_id uuid; v_name text;
begin
  new.opponent := nullif(btrim(regexp_replace(coalesce(new.opponent, ''), '\s+', ' ', 'g')), '');
  if new.opponent is null then new.opponent_id := null; return new; end if;
  v_key := private.opponent_key(new.opponent);
  insert into public.competition_opponents(name, name_key) values (new.opponent, v_key) on conflict (name_key) do nothing;
  select o.id, o.name into v_id, v_name from public.competition_opponents o where o.name_key = v_key;
  new.opponent := v_name; new.opponent_id := v_id;
  return new;
end $$;
drop trigger if exists competitions_set_opponent on public.competitions;
create trigger competitions_set_opponent before insert or update of opponent on public.competitions
  for each row execute function private.competitions_set_opponent();

-- Partidas que já existem entram na lista (o gatilho padroniza a grafia)
update public.competitions set opponent = opponent where opponent is not null;

-- Lista para o campo "Adversário": todos os nomes já usados no clube (o técnico só enxerga as próprias equipes na tabela)
create or replace function public.manager_opponent_names() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or coalesce(private.v2_role(), '') not in ('coach', 'admin') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(o.name order by private.opponent_key(o.name)) from public.competition_opponents o), '[]'::jsonb);
end $$;

-- Fim do ciclo: jogos da equipe contra cada adversário no ano (data de Brasília)
create or replace function public.manager_opponent_games(p_team uuid, p_year int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null or coalesce(private.v2_role(), '') not in ('coach', 'admin') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if not (coalesce(public.is_admin(), false) or exists (select 1 from public.team_coaches tc where tc.team_id = p_team and tc.coach_id = v_uid)) then
    raise exception 'Equipe sem acesso' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('opponent', x.name, 'games', x.games, 'played', x.played, 'wins', x.wins, 'losses', x.losses)
                     order by x.games desc, x.name)
    from (
      select o.name, count(*) filter (where c.status <> 'cancelled') as games,
             count(r.id) as played,
             count(*) filter (where r.outcome = 'win') as wins,
             count(*) filter (where r.outcome = 'loss') as losses
        from public.competitions c
        join public.competition_opponents o on o.id = c.opponent_id
        left join public.competition_results r on r.competition_id = c.id
       where c.team_id = p_team
         and extract(year from c.scheduled_at at time zone 'America/Sao_Paulo') = p_year
       group by o.name
    ) x), '[]'::jsonb);
end $$;

revoke all on function public.manager_opponent_names(), public.manager_opponent_games(uuid, int) from public, anon;
grant execute on function public.manager_opponent_names(), public.manager_opponent_games(uuid, int) to authenticated;

commit;
