-- 080 · Comunicados: o Huddle manda um aviso escrito para atletas e responsáveis, com confirmação de leitura.
--   * Público: todos os atletas ativos, um núcleo (training_locations) ou uma equipe.
--   * Quem envia: administração e coordenação para qualquer público; técnico só para uma equipe dele.
--     Atendimento e financeiro só leem. A regra fica aqui, pelo papel (v2_role), não pela permissão de página:
--     o Manager App pode chamar as mesmas funções depois.
--   * Quem recebe é gravado no envio (atleta e equipe daquele dia). Atleta que entra depois não recebe o antigo.
--   * Leitura por atleta: basta uma conta ligada ao atleta abrir. Atleta sem conta de atleta ou responsável ligada aparece à parte
--     ("sem acesso"), para não ser cobrado como "não leu".
--     O técnico vê leitura só dos atletas das equipes dele.
--   * Texto simples (sem HTML); a tela escapa tudo. Tirar do ar esconde da Área do Atleta e mantém o registro.
--   * Aviso no celular fica para depois (push para atletas e responsáveis ainda não existe).
begin;

create table if not exists public.v2_announcements (
  id bigserial primary key,
  title text not null check (char_length(title) between 3 and 120),
  body text not null check (char_length(body) between 1 and 2000),
  scope text not null check (scope in ('all', 'location', 'team')),
  target_id uuid,
  target_name text,
  sender_label text not null,
  sent_by uuid references auth.users(id) on delete set null,
  sent_name text,
  sent_role text not null,
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  archived_by uuid references auth.users(id) on delete set null,
  check ((scope = 'all') = (target_id is null))
);
create index if not exists v2_announcements_created_idx on public.v2_announcements(created_at desc);

create table if not exists public.v2_announcement_recipients (
  announcement_id bigint not null references public.v2_announcements(id) on delete cascade,
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  team_id uuid,
  read_at timestamptz,
  read_by uuid references auth.users(id) on delete set null,
  primary key (announcement_id, athlete_id)
);
create index if not exists v2_announcement_recipients_athlete_idx on public.v2_announcement_recipients(athlete_id);

alter table public.v2_announcements enable row level security;
alter table public.v2_announcement_recipients enable row level security;
revoke all on public.v2_announcements, public.v2_announcement_recipients from public, anon, authenticated;
revoke all on sequence public.v2_announcements_id_seq from public, anon, authenticated;

-- Equipes do técnico logado
create or replace function private.ann_coach_teams() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select tc.team_id from public.team_coaches tc where tc.coach_id = (select auth.uid())
$$;

-- Atleta com alguma conta ligada (dele ou do responsável) (v2_athlete_access): só esses têm como ler
create or replace function private.ann_has_access(p_athlete uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.v2_athlete_access x where x.athlete_id = p_athlete)
$$;

-- Comunicado visível para quem está no Huddle: técnico só os que chegaram a atletas das equipes dele
create or replace function private.ann_staff_sees(p_id bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select case private.v2_role()
    when 'admin' then true when 'coordination' then true when 'attendance' then true when 'finance' then true
    when 'coach' then exists (select 1 from public.v2_announcement_recipients r
      where r.announcement_id = p_id and r.team_id in (select private.ann_coach_teams()))
    else false end
$$;

-- ─── Huddle: enviar ───
create or replace function public.announcement_send(p_title text, p_body text, p_scope text, p_target uuid default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_role text := private.v2_role(); v_title text := btrim(coalesce(p_title, '')); v_body text := btrim(coalesce(p_body, ''));
  v_target_name text; v_label text; v_name text; v_id bigint; v_n int;
begin
  if v_role is null or v_role not in ('admin', 'coordination', 'coach') then
    raise exception 'Seu perfil não envia comunicados.' using errcode = '42501';
  end if;
  if p_scope is null or p_scope not in ('all', 'location', 'team') then raise exception 'Escolha para quem enviar.' using errcode = 'P0001'; end if;
  if (p_scope = 'all') <> (p_target is null) then raise exception 'Escolha o núcleo ou a equipe.' using errcode = 'P0001'; end if;
  if v_role = 'coach' and (p_scope <> 'team' or not exists (select 1 from public.team_coaches tc where tc.coach_id = (select auth.uid()) and tc.team_id = p_target)) then
    raise exception 'O técnico envia comunicados só para as próprias equipes.' using errcode = '42501';
  end if;
  if char_length(v_title) < 3 or char_length(v_title) > 120 then raise exception 'Título: de 3 a 120 caracteres.' using errcode = 'P0001', hint = 'validation'; end if;
  if char_length(v_body) < 1 or char_length(v_body) > 2000 then raise exception 'Texto: até 2.000 caracteres.' using errcode = 'P0001', hint = 'validation'; end if;

  if p_scope = 'team' then select t.name into v_target_name from public.teams t where t.id = p_target and t.is_active is true;
  elsif p_scope = 'location' then select l.name into v_target_name from public.training_locations l where l.id = p_target;
  end if;
  if p_scope <> 'all' and v_target_name is null then raise exception 'Núcleo ou equipe não encontrado.' using errcode = 'P0001'; end if;

  select nullif(btrim(p.full_name), '') into v_name from public.profiles p where p.id = (select auth.uid());
  v_label := case v_role when 'admin' then 'Administração Apollo' when 'coordination' then 'Coordenação Apollo'
    else 'Técnico(a) ' || coalesce(initcap(lower(split_part(v_name, ' ', 1))), 'da equipe') end;

  insert into public.v2_announcements (title, body, scope, target_id, target_name, sender_label, sent_by, sent_name, sent_role)
    values (v_title, v_body, p_scope, p_target, v_target_name, v_label, (select auth.uid()), coalesce(v_name, 'Equipe'), v_role)
    returning id into v_id;
  insert into public.v2_announcement_recipients (announcement_id, athlete_id, team_id)
    select v_id, a.id, a.team_id from public.athletes a left join public.teams t on t.id = a.team_id
    where a.is_active is true
      and (p_scope = 'all' or (p_scope = 'team' and a.team_id = p_target) or (p_scope = 'location' and t.location_id = p_target));
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'Nenhum atleta ativo neste público: o comunicado não foi enviado.' using errcode = 'P0001'; end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'recipients', v_n,
    'reachable', (select count(*) from public.v2_announcement_recipients r where r.announcement_id = v_id and private.ann_has_access(r.athlete_id)));
end $$;

-- ─── Huddle: lista, com leitura e o que cada perfil pode fazer ───
create or replace function public.announcements_panel() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_role text := private.v2_role(); v_coach boolean;
begin
  if v_role is null or v_role not in ('admin', 'coordination', 'attendance', 'finance', 'coach') then
    raise exception 'Seu perfil não vê comunicados.' using errcode = '42501';
  end if;
  v_coach := v_role = 'coach';
  return jsonb_build_object(
    'role', v_role,
    'can_send', v_role in ('admin', 'coordination', 'coach'),
    'can_send_all', v_role in ('admin', 'coordination'),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'location_id', t.location_id) order by t.name)
      from public.teams t where t.is_active is true and (not v_coach or t.id in (select private.ann_coach_teams()))), '[]'::jsonb),
    'locations', case when v_coach then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) order by l.name)
      from public.training_locations l where exists (select 1 from public.teams t where t.location_id = l.id and t.is_active is true)), '[]'::jsonb) end,
    'items', coalesce((select jsonb_agg(x order by x ->> 'created_at' desc) from (
      select jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'scope', a.scope, 'target_name', a.target_name,
        'sender_label', a.sender_label, 'sent_name', a.sent_name, 'created_at', a.created_at, 'archived', a.archived_at is not null,
        'total', count(r.athlete_id), 'read', count(r.read_at), 'reachable', count(*) filter (where private.ann_has_access(r.athlete_id)),
        'can_archive', a.archived_at is null and (v_role in ('admin', 'coordination') or a.sent_by = (select auth.uid()))) x
      from public.v2_announcements a
      join public.v2_announcement_recipients r on r.announcement_id = a.id
        and (not v_coach or r.team_id in (select private.ann_coach_teams()))
      where a.created_at > now() - interval '180 days'
      group by a.id order by a.created_at desc limit 60) s), '[]'::jsonb));
end $$;

-- Quem leu e quem ainda não leu (o técnico vê só os atletas das equipes dele)
create or replace function public.announcement_detail(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_coach boolean := private.v2_role() = 'coach';
begin
  if not coalesce(private.ann_staff_sees(p_id), false) then raise exception 'Comunicado não encontrado.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', a.full_name, 'team', t.name, 'read_at', r.read_at, 'access', private.ann_has_access(r.athlete_id))
      order by r.read_at is not null, t.name, a.full_name)
    from public.v2_announcement_recipients r join public.athletes a on a.id = r.athlete_id left join public.teams t on t.id = r.team_id
    where r.announcement_id = p_id and (not v_coach or r.team_id in (select private.ann_coach_teams()))), '[]'::jsonb);
end $$;

-- Tirar do ar: some da Área do Atleta; o registro fica
create or replace function public.announcement_archive(p_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare a public.v2_announcements;
begin
  select * into a from public.v2_announcements where id = p_id for update;
  if a.id is null or not coalesce(private.ann_staff_sees(p_id), false) then raise exception 'Comunicado não encontrado.' using errcode = '42501'; end if;
  if not (private.v2_role() in ('admin', 'coordination') or a.sent_by = (select auth.uid())) then
    raise exception 'Só quem enviou, a administração ou a coordenação tiram do ar.' using errcode = '42501';
  end if;
  update public.v2_announcements set archived_at = coalesce(archived_at, now()), archived_by = coalesce(archived_by, (select auth.uid())) where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- ─── Área do Atleta: comunicados de todos os atletas da conta, dos últimos 90 dias ───
create or replace function public.my_announcements() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x ->> 'created_at' desc), '[]'::jsonb) from (
    select jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'sender_label', a.sender_label, 'created_at', a.created_at,
      'athletes', jsonb_agg(jsonb_build_object('id', r.athlete_id, 'read', r.read_at is not null) order by r.athlete_id),
      'read', bool_and(r.read_at is not null)) x
    from public.v2_announcements a join public.v2_announcement_recipients r on r.announcement_id = a.id
    where a.archived_at is null and a.created_at > now() - interval '90 days' and private.v2_portal_link(r.athlete_id)
    group by a.id order by a.created_at desc limit 40) s
$$;

-- Abriu: marca lido para os atletas da conta que receberam
create or replace function public.announcement_read(p_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_n int;
begin
  update public.v2_announcement_recipients r set read_at = now(), read_by = (select auth.uid())
    where r.announcement_id = p_id and r.read_at is null and private.v2_portal_link(r.athlete_id)
      and exists (select 1 from public.v2_announcements a where a.id = p_id and a.archived_at is null);
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'marked', v_n);
end $$;

-- ─── Permissões ───
revoke all on function private.ann_coach_teams(), private.ann_staff_sees(bigint), private.ann_has_access(uuid) from public, anon, authenticated;
revoke all on function public.announcement_send(text, text, text, uuid), public.announcements_panel(), public.announcement_detail(bigint),
  public.announcement_archive(bigint), public.my_announcements(), public.announcement_read(bigint) from public, anon;
grant execute on function public.announcement_send(text, text, text, uuid), public.announcements_panel(), public.announcement_detail(bigint),
  public.announcement_archive(bigint), public.my_announcements(), public.announcement_read(bigint) to authenticated;

commit;
