-- 120 · Convocação do técnico: rascunho, envio pelo app e envio por e-mail (12/12/2026)
--   · A convocação passa a ter uma lista própria por jogo (v2_callup_lists) com três momentos:
--       rascunho (só o técnico vê) → enviada pelo app (os convocados recebem o aviso no Atleta Apollo; ainda pode ser editada)
--       → enviada por e-mail (travada: o e-mail não volta atrás, então a lista não muda mais).
--   · Só o envio pelo app grava em v2_competition_callups, que é o que dispara o aviso no Atleta Apollo (096).
--     Antes, qualquer "enviar" já gravava ali.
--   · Não há mais PDF: a mensagem do e-mail o substitui, assinada pelo técnico (nome, telefone e cargo).
--   · O e-mail sai pelo Apps Script do clube; o banco entrega os destinatários e o texto-base já conferidos
--     (atleta e responsável de cada convocado, jogos do mesmo dia) e trava a lista.
--   · A posição de cada atleta vem do cadastro (athletes.position) ou, na falta, da última rematrícula.
begin;

create table if not exists public.v2_callup_lists (
  competition_id uuid primary key references public.competitions(id) on delete cascade,
  team_id uuid not null references public.teams(id),
  selection jsonb not null default '[]'::jsonb,           -- [{ "id": "<atleta>", "position": "Levantador" | null }]
  status text not null default 'draft' check (status in ('draft', 'app')),
  locked boolean not null default false,                  -- e-mail disparado: não edita mais
  app_sent_at timestamptz,
  emailed_at timestamptz,
  email_count integer,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.v2_callup_lists enable row level security;
revoke all on public.v2_callup_lists from public, anon, authenticated;

create or replace function private.callup_can(p_team uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.is_admin(), false) or exists (
    select 1 from public.team_coaches tc join public.profiles p on p.id = tc.coach_id
    where tc.team_id = p_team and tc.coach_id = (select auth.uid()) and p.is_active is true)
$$;

-- Só atletas ativos da equipe, sem repetir, com a posição normalizada
create or replace function private.callup_clean(p_team uuid, p_selection jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'position', x.pos)), '[]'::jsonb)
    from (select distinct on (a.id) a.id, nullif(left(e->>'position', 40), '') as pos
            from jsonb_array_elements(coalesce(p_selection, '[]'::jsonb)) e
            join public.athletes a on a.id = (e->>'id')::uuid and a.team_id = p_team and a.is_active) x
$$;

-- A gravação no app não vale depois do e-mail (a lista que foi por e-mail é a lista final)
create or replace function public.record_callup(p_competition uuid, p_athletes jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare c record; v_ids uuid[]; n integer;
begin
  select * into c from public.competitions where id = p_competition;
  if c.id is null then raise exception 'Competição não encontrada'; end if;
  if not (public.is_admin() or exists (select 1 from public.team_coaches where team_id = c.team_id and coach_id = (select auth.uid()))) then
    raise exception 'Sem permissão para convocar nesta equipe';
  end if;
  if exists (select 1 from public.v2_callup_lists l where l.competition_id = p_competition and l.locked) then
    raise exception 'A convocação já foi enviada por e-mail e não pode mais ser alterada' using errcode = 'P0001';
  end if;
  select coalesce(array_agg((e->>'id')::uuid), '{}') into v_ids from jsonb_array_elements(coalesce(p_athletes, '[]'::jsonb)) e;
  delete from public.v2_competition_callups where competition_id = p_competition and not (athlete_id = any(v_ids));
  insert into public.v2_competition_callups (competition_id, athlete_id, position, called_by)
  select p_competition, a.id, nullif(left(e->>'position', 40), ''), (select auth.uid())
    from jsonb_array_elements(coalesce(p_athletes, '[]'::jsonb)) e join public.athletes a on a.id = (e->>'id')::uuid and a.team_id = c.team_id
  on conflict (competition_id, athlete_id) do update set position = excluded.position;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.record_callup(uuid, jsonb) from public, anon;
grant execute on function public.record_callup(uuid, jsonb) to authenticated;

-- Abre a convocação: lista salva, situação e a posição cadastrada de cada atleta ativo da equipe
create or replace function public.manager_callup_get(p_competition uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c record; l record;
begin
  select * into c from public.competitions where id = p_competition;
  if c.id is null then raise exception 'Competição não encontrada'; end if;
  if not private.callup_can(c.team_id) then raise exception 'Sem permissão para esta equipe' using errcode = '42501'; end if;
  select * into l from public.v2_callup_lists where competition_id = p_competition;
  return jsonb_build_object(
    'selection', coalesce(l.selection, '[]'::jsonb), 'status', coalesce(l.status, 'draft'), 'locked', coalesce(l.locked, false),
    'app_sent_at', l.app_sent_at, 'emailed_at', l.emailed_at, 'email_count', l.email_count, 'saved', l.competition_id is not null,
    'positions', coalesce((select jsonb_object_agg(a.id, coalesce(nullif(btrim(a.position), ''), r.position))
        from public.athletes a
        left join lateral (select nullif(btrim(x.position), '') position from public.reenrollments x
                            where x.athlete_id = a.id and nullif(btrim(x.position), '') is not null order by x.created_at desc limit 1) r on true
       where a.team_id = c.team_id and a.is_active and coalesce(nullif(btrim(a.position), ''), r.position) is not null), '{}'::jsonb));
end $$;

-- Guarda o rascunho. Se já foi enviada pelo app, a edição também atualiza o app (quem entra recebe o aviso; quem sai deixa de ver).
create or replace function public.manager_callup_save(p_competition uuid, p_selection jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c record; l record; v_sel jsonb;
begin
  select * into c from public.competitions where id = p_competition;
  if c.id is null then raise exception 'Competição não encontrada'; end if;
  if not private.callup_can(c.team_id) then raise exception 'Sem permissão para esta equipe' using errcode = '42501'; end if;
  select * into l from public.v2_callup_lists where competition_id = p_competition for update;
  if l.locked then raise exception 'A convocação já foi enviada por e-mail e não pode mais ser alterada' using errcode = 'P0001'; end if;
  v_sel := private.callup_clean(c.team_id, p_selection);
  insert into public.v2_callup_lists (competition_id, team_id, selection, updated_by)
    values (p_competition, c.team_id, v_sel, (select auth.uid()))
  on conflict (competition_id) do update set selection = excluded.selection, updated_by = excluded.updated_by, updated_at = now();
  if coalesce(l.status, 'draft') = 'app' then perform public.record_callup(p_competition, v_sel); end if;
  return jsonb_build_object('status', coalesce(l.status, 'draft'), 'count', jsonb_array_length(v_sel));
end $$;

-- Envia pelo app: grava em v2_competition_callups (o gatilho avisa cada convocado no Atleta Apollo)
create or replace function public.manager_callup_send_app(p_competition uuid, p_selection jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c record; l record; v_sel jsonb;
begin
  select * into c from public.competitions where id = p_competition;
  if c.id is null then raise exception 'Competição não encontrada'; end if;
  if not private.callup_can(c.team_id) then raise exception 'Sem permissão para esta equipe' using errcode = '42501'; end if;
  select * into l from public.v2_callup_lists where competition_id = p_competition for update;
  if l.locked then raise exception 'A convocação já foi enviada por e-mail e não pode mais ser alterada' using errcode = 'P0001'; end if;
  v_sel := private.callup_clean(c.team_id, p_selection);
  if jsonb_array_length(v_sel) = 0 then raise exception 'Selecione pelo menos um atleta' using errcode = 'P0001'; end if;
  insert into public.v2_callup_lists (competition_id, team_id, selection, status, app_sent_at, updated_by)
    values (p_competition, c.team_id, v_sel, 'app', now(), (select auth.uid()))
  on conflict (competition_id) do update set selection = excluded.selection, status = 'app',
    app_sent_at = coalesce(public.v2_callup_lists.app_sent_at, now()), updated_by = excluded.updated_by, updated_at = now();
  perform public.record_callup(p_competition, v_sel);
  return jsonb_build_object('status', 'app', 'count', jsonb_array_length(v_sel));
end $$;

-- Descarta o rascunho. Convocação já enviada pelo app não se descarta aqui (os atletas já a viram).
create or replace function public.manager_callup_discard(p_competition uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c record; l record;
begin
  select * into c from public.competitions where id = p_competition;
  if c.id is null then raise exception 'Competição não encontrada'; end if;
  if not private.callup_can(c.team_id) then raise exception 'Sem permissão para esta equipe' using errcode = '42501'; end if;
  select * into l from public.v2_callup_lists where competition_id = p_competition for update;
  if l.competition_id is null then return; end if;
  if l.status <> 'draft' or l.locked then raise exception 'Convocação já enviada não pode ser descartada' using errcode = 'P0001'; end if;
  delete from public.v2_callup_lists where competition_id = p_competition;
end $$;

-- Prepara o e-mail: TRAVA a lista e entrega destinatários e dados do evento. Se o envio falhar, pode preparar de novo.
create or replace function public.manager_callup_email_prepare(p_competition uuid, p_selection jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c record; l record; v_sel jsonb; v_day date; v_first timestamptz;
begin
  select c0.*, t.name as team_name into c from public.competitions c0 join public.teams t on t.id = c0.team_id where c0.id = p_competition;
  if c.id is null then raise exception 'Competição não encontrada'; end if;
  if not private.callup_can(c.team_id) then raise exception 'Sem permissão para esta equipe' using errcode = '42501'; end if;
  select * into l from public.v2_callup_lists where competition_id = p_competition for update;
  if l.emailed_at is not null then raise exception 'Esta convocação já foi enviada por e-mail' using errcode = 'P0001'; end if;
  v_sel := private.callup_clean(c.team_id, coalesce(p_selection, l.selection));
  if jsonb_array_length(v_sel) = 0 then raise exception 'Selecione pelo menos um atleta' using errcode = 'P0001'; end if;
  insert into public.v2_callup_lists (competition_id, team_id, selection, locked, updated_by)
    values (p_competition, c.team_id, v_sel, true, (select auth.uid()))
  on conflict (competition_id) do update set selection = excluded.selection, locked = true, updated_by = excluded.updated_by, updated_at = now();
  v_day := (c.scheduled_at at time zone 'America/Sao_Paulo')::date;
  select min(x.scheduled_at) into v_first from public.competitions x
   where x.team_id = c.team_id and btrim(lower(x.name)) = btrim(lower(c.name)) and x.status <> 'cancelled'
     and (x.scheduled_at at time zone 'America/Sao_Paulo')::date = v_day;
  return jsonb_build_object(
    'coach', (select jsonb_build_object('name', pr.full_name, 'phone', nullif(btrim(pr.phone), ''), 'email', pr.email)
                from public.profiles pr where pr.id = (select auth.uid())),
    'event', jsonb_build_object('name', c.name, 'team', c.team_name, 'type', c.competition_type, 'scheduled_at', c.scheduled_at,
       'first_game_at', v_first, 'venue_name', c.venue_name, 'venue_address', c.venue_address),
    'games', coalesce((select jsonb_agg(jsonb_build_object('opponent', x.opponent, 'scheduled_at', x.scheduled_at, 'round', x.round) order by x.scheduled_at)
        from public.competitions x
       where x.team_id = c.team_id and btrim(lower(x.name)) = btrim(lower(c.name)) and x.status <> 'cancelled'
         and (x.scheduled_at at time zone 'America/Sao_Paulo')::date = v_day), '[]'::jsonb),
    'recipients', coalesce((select jsonb_agg(jsonb_build_object('athlete_id', a.id, 'name', a.full_name, 'position', s.pos,
          'emails', (select coalesce(jsonb_agg(distinct lower(btrim(m))), '[]'::jsonb) from unnest(array[a.email, a.parent_email]) m
                      where m is not null and btrim(m) ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')) order by a.full_name)
        from (select (e->>'id')::uuid id, e->>'position' pos from jsonb_array_elements(v_sel) e) s join public.athletes a on a.id = s.id), '[]'::jsonb));
end $$;

-- Confirma que os e-mails saíram (a lista fica travada de vez)
create or replace function public.manager_callup_email_done(p_competition uuid, p_sent integer) returns void
language plpgsql security definer set search_path = '' as $$
declare c record;
begin
  select * into c from public.competitions where id = p_competition;
  if c.id is null then raise exception 'Competição não encontrada'; end if;
  if not private.callup_can(c.team_id) then raise exception 'Sem permissão para esta equipe' using errcode = '42501'; end if;
  update public.v2_callup_lists set emailed_at = now(), email_count = greatest(coalesce(p_sent, 0), 0), updated_at = now()
   where competition_id = p_competition and locked;
end $$;

revoke all on function public.manager_callup_get(uuid), public.manager_callup_save(uuid, jsonb), public.manager_callup_send_app(uuid, jsonb),
  public.manager_callup_discard(uuid), public.manager_callup_email_prepare(uuid, jsonb), public.manager_callup_email_done(uuid, integer) from public, anon;
grant execute on function public.manager_callup_get(uuid), public.manager_callup_save(uuid, jsonb), public.manager_callup_send_app(uuid, jsonb),
  public.manager_callup_discard(uuid), public.manager_callup_email_prepare(uuid, jsonb), public.manager_callup_email_done(uuid, integer) to authenticated;

commit;
