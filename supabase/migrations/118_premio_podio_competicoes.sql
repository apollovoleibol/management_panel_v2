-- 118 · Prêmio de pódio nas competições (bonificação dos técnicos).
--   Equipe que termina uma competição em 1º, 2º ou 3º lugar na classificação geral dá a cada técnico da equipe
--   um valor fixo: R$ 150, R$ 100 ou R$ 50. Vale para cada competição, separadamente.
--   · A competição precisa estar no Manager App (Competições/Scout): só torneio ou campeonato, nunca amistoso ou jogo avulso.
--     Uma competição = os jogos da mesma equipe, com o mesmo nome, no mesmo ano (o app grava uma linha por partida).
--   · O técnico da equipe (ou a administração) registra a colocação final depois do último jogo.
--   · Cada técnico da equipe recebe o valor cheio (decisão de 11/12/2026). Entra como lançamento da Folha
--     (v2_coach_items, kind 'extra', com podium_id), aguardando revisão no Huddle, na data do último jogo:
--     vai para a folha do mês em que a competição se encerrou. Pendente bloqueia o pagamento do mês, como os demais.
--   · Se a folha daquele mês já foi paga, o prêmio entra na folha do mês corrente, com o mês original na descrição.
--   · Não depende dos critérios em % nem das substituições (decisão de 11/12/2026): é um valor à parte.
--   · Vale para competições encerradas a partir do início da bonificação (effective_from, 01/02/2027). Antes disso a
--     colocação fica registrada, sem prêmio.
begin;

-- ─── 1. Colocação final ──────────────────────────────────────────────────────
create table if not exists public.v2_competition_podiums (
  id uuid primary key default gen_random_uuid(),
  competition_id uuid not null references public.competitions(id) on delete restrict,  -- último jogo da competição
  team_id uuid not null references public.teams(id),
  competition_name text not null,
  name_key text not null,
  season_year smallint not null,
  placement smallint not null check (placement between 1 and 3),
  ended_on date not null,
  prize_cents integer not null default 0 check (prize_cents >= 0),
  registered_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists v2_competition_podiums_team on public.v2_competition_podiums(team_id, name_key, season_year);
alter table public.v2_competition_podiums enable row level security;
revoke all on public.v2_competition_podiums from public, anon, authenticated;

alter table public.v2_coach_items add column if not exists podium_id uuid references public.v2_competition_podiums(id) on delete restrict;
create index if not exists v2_coach_items_podium on public.v2_coach_items(podium_id) where podium_id is not null;

-- Valores fixos por colocação, em centavos
create or replace function private.podium_prize_cents(p_placement int) returns integer
language sql immutable set search_path = '' as $$
  select case p_placement when 1 then 15000 when 2 then 10000 when 3 then 5000 else 0 end
$$;

-- Situação a partir dos lançamentos: sem lançamento = registrada sem prêmio; algum aprovado = aprovada;
-- todos reprovados = reprovada (pode registrar de novo); senão, aguardando revisão
create or replace function private.podium_status(p_podium uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when not exists (select 1 from public.v2_coach_items i where i.podium_id = p_podium) then 'recorded'
    when exists (select 1 from public.v2_coach_items i where i.podium_id = p_podium and i.status = 'approved') then 'approved'
    when not exists (select 1 from public.v2_coach_items i where i.podium_id = p_podium and i.status <> 'rejected') then 'rejected'
    else 'pending' end
$$;

create or replace function private.podium_can_register(p_team uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.is_admin(), false) or exists (
    select 1 from public.team_coaches tc join public.profiles p on p.id = tc.coach_id
    where tc.team_id = p_team and tc.coach_id = (select auth.uid()) and p.is_active is true)
$$;

-- ─── 2. Registrar a colocação final (Manager App) ────────────────────────────
create or replace function public.manager_register_podium(p_competition uuid, p_placement integer) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_c record; v_key text; v_year int; v_last_id uuid; v_last date; v_today date := private.v2_today();
  v_from date := (private.bonus_settings()->>'effective_from')::date;
  v_prize integer; v_id uuid; v_team text; v_date date; v_desc text; v_n int := 0; r record;
begin
  if v_uid is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select c.* into v_c from public.competitions c where c.id = p_competition;
  if not found then raise exception 'Competição não encontrada.' using errcode = 'P0001'; end if;
  if not private.podium_can_register(v_c.team_id) then
    raise exception 'Apenas técnicos da equipe ou a administração podem registrar a colocação final.' using errcode = '42501';
  end if;
  if coalesce(v_c.competition_type, '') not in ('tournament', 'championship') then
    raise exception 'A colocação final vale para torneios e campeonatos. Confira o tipo da competição.' using errcode = 'P0001';
  end if;
  if v_c.status in ('cancelled', 'postponed') then
    raise exception 'Competição cancelada ou adiada.' using errcode = 'P0001';
  end if;
  if p_placement is null or p_placement not between 1 and 3 then
    raise exception 'Escolha 1º, 2º ou 3º lugar.' using errcode = 'P0001';
  end if;

  v_key := lower(btrim(v_c.name));
  v_year := extract(year from (v_c.scheduled_at at time zone 'America/Sao_Paulo'))::int;
  -- Um registro por competição, mesmo com dois pedidos ao mesmo tempo
  perform pg_advisory_xact_lock(hashtext('podium|' || v_c.team_id::text || '|' || v_key || '|' || v_year));

  select g.id, (g.scheduled_at at time zone 'America/Sao_Paulo')::date into v_last_id, v_last
    from public.competitions g
    where g.team_id = v_c.team_id and lower(btrim(g.name)) = v_key
      and extract(year from (g.scheduled_at at time zone 'America/Sao_Paulo'))::int = v_year
      and g.status not in ('cancelled', 'postponed')
    order by g.scheduled_at desc limit 1;
  if v_last > v_today then
    raise exception 'O último jogo desta competição é em %. Registre a colocação final depois dele.', to_char(v_last, 'DD/MM') using errcode = 'P0001';
  end if;
  -- Mesma competição pelo nome, ou por um dos jogos dela (o jogo pode ter sido renomeado depois do registro)
  if exists (select 1 from public.v2_competition_podiums p where private.podium_status(p.id) <> 'rejected'
             and ((p.team_id = v_c.team_id and p.name_key = v_key and p.season_year = v_year)
               or p.competition_id = p_competition or p.competition_id = v_last_id)) then
    raise exception 'A colocação final desta competição já foi registrada.' using errcode = 'P0001';
  end if;

  v_prize := case when v_last >= v_from then private.podium_prize_cents(p_placement) else 0 end;
  insert into public.v2_competition_podiums(competition_id, team_id, competition_name, name_key, season_year, placement, ended_on, prize_cents, registered_by)
    values (v_last_id, v_c.team_id, btrim(v_c.name), v_key, v_year, p_placement, v_last, v_prize, v_uid)
    returning id into v_id;

  if v_prize > 0 then
    select t.name into v_team from public.teams t where t.id = v_c.team_id;
    for r in select distinct tc.coach_id from public.team_coaches tc
        join public.profiles p on p.id = tc.coach_id and p.is_active is true
        where tc.team_id = v_c.team_id loop
      v_date := v_last;
      v_desc := 'Pódio · ' || p_placement || 'º lugar · ' || btrim(v_c.name) || ' (' || coalesce(v_team, 'equipe') || ')';
      -- Folha do mês de encerramento já paga: entra na folha do mês corrente
      if exists (select 1 from public.v2_coach_payouts z where z.coach_id = r.coach_id and z.month = date_trunc('month', v_last)::date) then
        v_date := v_today;
        v_desc := v_desc || ' · encerrada em ' || to_char(v_last, 'MM/YYYY');
      end if;
      if exists (select 1 from public.v2_coach_payouts z where z.coach_id = r.coach_id and z.month = date_trunc('month', v_date)::date) then
        raise exception 'A folha deste mês de um dos técnicos da equipe já foi paga. Peça à administração para lançar o prêmio como extra.' using errcode = 'P0001';
      end if;
      insert into public.v2_coach_items(coach_id, team_id, item_date, kind, description, hours, amount_cents, status, created_by, podium_id)
        values (r.coach_id, v_c.team_id, v_date, 'extra', v_desc, 0, v_prize, 'pending', v_uid, v_id);
      v_n := v_n + 1;
    end loop;
  end if;

  return jsonb_build_object('id', v_id, 'placement', p_placement, 'ended_on', v_last, 'prize_cents', v_prize, 'coaches', v_n,
    'applies', v_last >= v_from, 'effective_from', v_from, 'status', private.podium_status(v_id));
end $$;

-- Desfazer enquanto ninguém revisou (técnico registrou a colocação errada)
create or replace function public.manager_undo_podium(p_podium uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_team uuid;
begin
  select p.team_id into v_team from public.v2_competition_podiums p where p.id = p_podium for update;
  if v_team is null then raise exception 'Colocação não encontrada.' using errcode = 'P0001'; end if;
  if not private.podium_can_register(v_team) then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if exists (select 1 from public.v2_coach_items i where i.podium_id = p_podium and i.status <> 'pending') then
    raise exception 'A colocação já foi revisada na Folha. Fale com a administração.' using errcode = 'P0001';
  end if;
  delete from public.v2_coach_items i where i.podium_id = p_podium;
  delete from public.v2_competition_podiums p where p.id = p_podium;
  return jsonb_build_object('ok', true);
end $$;

-- ─── 3. Leitura ──────────────────────────────────────────────────────────────
-- Manager App (Competições): colocações das equipes que a pessoa enxerga. Sem valores de outros técnicos:
-- só o valor fixo da colocação, que é a regra.
create or replace function public.manager_podiums() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_admin boolean := coalesce(public.is_admin(), false);
begin
  if v_uid is null or coalesce(private.v2_role(), '') not in ('coach', 'admin') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'competition_id', p.competition_id, 'team_id', p.team_id,
      'name_key', p.name_key, 'season_year', p.season_year, 'placement', p.placement, 'ended_on', p.ended_on,
      'prize_cents', p.prize_cents, 'status', private.podium_status(p.id),
      'can_undo', private.podium_can_register(p.team_id) and not exists (select 1 from public.v2_coach_items i where i.podium_id = p.id and i.status <> 'pending'))
      order by p.ended_on desc)
    from public.v2_competition_podiums p
    where v_admin or exists (select 1 from public.team_coaches tc where tc.team_id = p.team_id and tc.coach_id = v_uid)), '[]'::jsonb);
end $$;

-- Manager App (Bonificação): os prêmios de pódio do próprio técnico no mês da folha
create or replace function public.manager_my_podiums(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_start date := date_trunc('month', p_month)::date;
begin
  if v_uid is null or coalesce(private.v2_role(), '') not in ('coach', 'admin') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if p_month is null then raise exception 'Mês inválido.' using errcode = 'P0001'; end if;
  return jsonb_build_object('month', to_char(v_start, 'YYYY-MM'),
    'effective_from', private.bonus_settings()->>'effective_from',
    'prizes', jsonb_build_object('1', private.podium_prize_cents(1), '2', private.podium_prize_cents(2), '3', private.podium_prize_cents(3)),
    'items', coalesce((select jsonb_agg(jsonb_build_object('placement', p.placement, 'competition', p.competition_name, 'team', t.name,
        'ended_on', p.ended_on, 'amount_cents', i.amount_cents, 'status', i.status) order by p.ended_on, p.placement)
      from public.v2_coach_items i join public.v2_competition_podiums p on p.id = i.podium_id
      left join public.teams t on t.id = p.team_id
      where i.coach_id = v_uid and i.item_date >= v_start and i.item_date < (v_start + interval '1 month')::date), '[]'::jsonb));
end $$;

-- ─── 4. Permissões ───────────────────────────────────────────────────────────
revoke all on function private.podium_prize_cents(int), private.podium_status(uuid), private.podium_can_register(uuid) from public, anon, authenticated;
revoke all on function public.manager_register_podium(uuid, integer), public.manager_undo_podium(uuid), public.manager_podiums(),
  public.manager_my_podiums(date) from public, anon;
grant execute on function public.manager_register_podium(uuid, integer), public.manager_undo_podium(uuid), public.manager_podiums(),
  public.manager_my_podiums(date) to authenticated;

commit;
