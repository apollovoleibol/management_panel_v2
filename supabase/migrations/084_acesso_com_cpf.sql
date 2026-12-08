-- 084 · Acesso à Área do Atleta com confirmação de CPF.
--   Dois caminhos, os dois exigem o CPF no primeiro acesso:
--   * E-mail: quem entra com Google usando o e-mail do cadastro (do atleta adulto ou do responsável do menor).
--   * Link pelo WhatsApp: o Huddle gera um link pessoal por contato (vale 7 dias, uma conta só).
--   CPF: atleta adulto confirma o próprio CPF; menor (ou sem data de nascimento) só o CPF do responsável.
--   CPF ausente no cadastro nunca confere. Nada é revelado (nomes, quantidades) antes de o CPF conferir.
--   Limites: 5 erros em 30 minutos por conta; 5 erros no mesmo link o tiram do ar.
--   Desfazer no Huddle apaga o vínculo e bloqueia aquela conta para aquele atleta nos dois caminhos.
--   A matrícula v2 (058, v2_claim_pending_access) continua igual: liga pelo e-mail digitado na própria matrícula paga.
begin;

create table if not exists private.access_links (
  id bigserial primary key,
  token_hash bytea not null unique,
  athlete_ids uuid[] not null check (cardinality(athlete_ids) between 1 and 10),
  created_by uuid references auth.users(id) on delete set null,
  created_name text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  claimed_by uuid references auth.users(id) on delete set null,
  claimed_email text,
  claimed_at timestamptz,
  failures int not null default 0,
  revoked_at timestamptz,
  revoked_reason text
);
create index if not exists access_links_athletes_idx on private.access_links using gin (athlete_ids);

create table if not exists private.access_attempts (
  id bigserial primary key,
  user_id uuid not null,
  link_id bigint,
  ok boolean not null,
  at timestamptz not null default now()
);
create index if not exists access_attempts_user_idx on private.access_attempts(user_id, at);

create table if not exists private.access_blocks (
  user_id uuid not null,
  athlete_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, athlete_id)
);

-- Registro de cada acesso liberado (Huddle: "Acessos novos", com desfazer)
create table if not exists public.v2_access_log (
  id bigserial primary key,
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  user_id uuid not null,
  email text,
  method text not null check (method in ('email', 'link')),
  link_id bigint,
  sent_by_name text,
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_name text
);
alter table public.v2_access_log enable row level security;
revoke all on public.v2_access_log from public, anon, authenticated;
revoke all on sequence public.v2_access_log_id_seq from public, anon, authenticated;
revoke all on private.access_links, private.access_attempts, private.access_blocks from public, anon, authenticated;

-- Menor para o acesso: mesma regra de private.v2_portal_link (sem data de nascimento conta como menor)
create or replace function private.access_minor(p_birth date) returns boolean
language sql immutable set search_path = '' as $$
  select p_birth is null or p_birth > current_date - interval '18 years'
$$;

-- CPF confere: 11 dígitos dos dois lados; adulto só o próprio, menor só o do responsável
create or replace function private.access_cpf_ok(a public.athletes, p_digits text) returns boolean
language sql stable set search_path = '' as $$
  select length(p_digits) = 11 and case when private.access_minor(a.birth_date)
    then length(private.reenroll_digits(a.parent_cpf)) = 11 and private.reenroll_digits(a.parent_cpf) = p_digits
    else length(private.reenroll_digits(a.cpf)) = 11 and private.reenroll_digits(a.cpf) = p_digits end
$$;

-- E-mail confirmado de conta Google (o Google garante que só o dono entra com ele)
create or replace function private.access_google_email() returns text
language sql stable security definer set search_path = '' as $$
  select lower(u.email) from auth.users u
  where u.id = (select auth.uid()) and u.email_confirmed_at is not null
    and exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'google')
$$;

create or replace function private.access_link_hash(p_token text) returns bytea
language sql immutable set search_path = '' as $$ select extensions.digest(coalesce(p_token, ''), 'sha256') $$;

-- Estado do link para a conta logada: ok | usado | expirado | invalido
create or replace function private.access_link_state(l private.access_links) returns text
language sql stable set search_path = '' as $$
  select case when l.id is null or l.revoked_at is not null then 'invalido'
    when l.claimed_by is not null and l.claimed_by <> (select auth.uid()) then 'usado'
    when l.expires_at < now() then 'expirado' else 'ok' end
$$;

-- Atletas que esta conta pode confirmar agora (link válido + e-mail do cadastro), sem os já ligados ou bloqueados
create or replace function private.access_candidates(p_link private.access_links) returns setof public.athletes
language sql stable security definer set search_path = '' as $$
  select a.* from public.athletes a
  where a.is_active is true
    and (
      (private.access_link_state(p_link) = 'ok' and a.id = any (p_link.athlete_ids))
      or (private.access_google_email() is not null and lower(btrim(
            case when private.access_minor(a.birth_date) then a.parent_email else a.email end)) = private.access_google_email()))
    and not exists (select 1 from public.v2_athlete_access x where x.user_id = (select auth.uid()) and x.athlete_id = a.id)
    and not exists (select 1 from private.access_blocks b where b.user_id = (select auth.uid()) and b.athlete_id = a.id)
$$;

create or replace function private.access_locked() returns boolean
language sql stable security definer set search_path = '' as $$
  select (select count(*) from private.access_attempts t where t.user_id = (select auth.uid()) and not t.ok
    and t.at > now() - interval '30 minutes') >= 5
$$;

-- ─── Área do Atleta: o que esta conta pode fazer (nada de nomes antes do CPF) ───
create or replace function public.access_status(p_link text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare l private.access_links; v_state text;
begin
  if (select auth.uid()) is null then raise exception 'Entre com sua conta Google.' using errcode = '42501'; end if;
  if nullif(p_link, '') is not null then
    select * into l from private.access_links where token_hash = private.access_link_hash(p_link);
    v_state := private.access_link_state(l);
    -- Link já confirmado por esta conta e sem atleta pendente: terminou
    if v_state = 'ok' and l.claimed_by = (select auth.uid())
       and not exists (select 1 from private.access_candidates(l) c where c.id = any (l.athlete_ids)) then v_state := 'concluido'; end if;
  end if;
  return jsonb_build_object(
    'link', v_state,
    'can_confirm', exists (select 1 from private.access_candidates(l)),
    'locked', private.access_locked(),
    'linked', (select count(*) from public.v2_athlete_access x where x.user_id = (select auth.uid()) and private.v2_portal_link(x.athlete_id)));
end $$;

-- ─── Área do Atleta: confirmar o CPF e liberar ───
create or replace function public.access_confirm(p_cpf text, p_link text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); v_d text := private.reenroll_digits(p_cpf);
  l private.access_links; v_email text; v_n int := 0; v_from_link boolean := false; r public.athletes; v_names text[] := '{}';
begin
  if v_uid is null then raise exception 'Entre com sua conta Google.' using errcode = '42501'; end if;
  if private.access_locked() then
    return jsonb_build_object('ok', false, 'error', 'Muitas tentativas sem sucesso. Aguarde 30 minutos e tente de novo, ou fale com a secretaria da Apollo.');
  end if;
  if nullif(p_link, '') is not null then
    select * into l from private.access_links where token_hash = private.access_link_hash(p_link) for update;
  end if;
  if not exists (select 1 from private.access_candidates(l)) then
    return jsonb_build_object('ok', false, 'error', 'Não há cadastro para liberar com esta conta. Peça o link de acesso à secretaria pelo WhatsApp.');
  end if;
  select coalesce(u.email, '') into v_email from auth.users u where u.id = v_uid;

  for r in select * from private.access_candidates(l) c where private.access_cpf_ok(c, v_d) loop
    insert into public.v2_athlete_access(user_id, athlete_id, relation)
      values (v_uid, r.id, case when private.access_minor(r.birth_date) then 'guardian' else 'self' end)
      on conflict (user_id, athlete_id) do update set relation = excluded.relation;
    v_from_link := private.access_link_state(l) = 'ok' and r.id = any (l.athlete_ids);
    insert into public.v2_access_log(athlete_id, user_id, email, method, link_id, sent_by_name)
      values (r.id, v_uid, lower(v_email), case when v_from_link then 'link' else 'email' end,
              case when v_from_link then l.id end, case when v_from_link then l.created_name end);
    v_n := v_n + 1; v_names := v_names || split_part(r.full_name, ' ', 1);
  end loop;

  if v_n = 0 then
    insert into private.access_attempts(user_id, link_id, ok) values (v_uid, l.id, false);
    if l.id is not null and private.access_link_state(l) = 'ok' then
      update private.access_links set failures = failures + 1,
        revoked_at = case when failures + 1 >= 5 then now() else revoked_at end,
        revoked_reason = case when failures + 1 >= 5 then 'tentativas' else revoked_reason end
        where id = l.id;
    end if;
    return jsonb_build_object('ok', false, 'error', 'O CPF não confere com o cadastro. Confira e tente de novo.');
  end if;

  insert into private.access_attempts(user_id, link_id, ok) values (v_uid, l.id, true);
  -- O link passa a ser desta conta: outra conta não usa mais
  if l.id is not null and exists (select 1 from public.v2_access_log g where g.link_id = l.id and g.user_id = v_uid and g.undone_at is null) then
    update private.access_links set claimed_by = coalesce(claimed_by, v_uid), claimed_email = coalesce(claimed_email, lower(v_email)),
      claimed_at = coalesce(claimed_at, now()) where id = l.id;
  end if;
  return jsonb_build_object('ok', true, 'linked', v_n, 'names', to_jsonb(v_names),
    'pending', (select count(*) from private.access_candidates((select x from private.access_links x where x.id = l.id))));
end $$;

-- ─── Huddle ───
create or replace function private.access_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.v2_role() in ('admin', 'coordination', 'attendance'), false)
$$;

-- WhatsApp e nome de quem recebe o link: responsável para menor, o próprio atleta para adulto
create or replace function private.access_contact(a public.athletes) returns jsonb
language sql stable set search_path = '' as $$
  select case when private.access_minor(a.birth_date)
    then jsonb_build_object('phone', private.reenroll_phone(a.parent_phone), 'name', nullif(btrim(a.parent_name), ''))
    else jsonb_build_object('phone', private.reenroll_phone(a.phone), 'name', a.full_name) end
$$;

-- Novo link para um contato (até 10 atletas, ex.: irmãos). Links antigos e não usados desses atletas saem do ar.
create or replace function public.access_link_create(p_athletes uuid[]) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_token text; v_ids uuid[]; v_name text; a public.athletes;
begin
  if not private.access_staff() then raise exception 'Seu perfil não envia links de acesso.' using errcode = '42501'; end if;
  select array_agg(x.id order by x.full_name) into v_ids from public.athletes x where x.id = any (p_athletes) and x.is_active is true;
  if v_ids is null or cardinality(v_ids) <> cardinality(p_athletes) or cardinality(v_ids) > 10 then
    raise exception 'Escolha de 1 a 10 atletas ativos.' using errcode = 'P0001';
  end if;
  select * into a from public.athletes where id = v_ids[1];
  update private.access_links set revoked_at = now(), revoked_reason = 'novo link'
    where revoked_at is null and claimed_by is null and athlete_ids && v_ids;
  select coalesce(nullif(btrim(p.full_name), ''), 'Equipe') into v_name from public.profiles p where p.id = (select auth.uid());
  v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
  insert into private.access_links(token_hash, athlete_ids, created_by, created_name, expires_at)
    values (private.access_link_hash(v_token), v_ids, (select auth.uid()), coalesce(v_name, 'Equipe'), now() + interval '7 days');
  return jsonb_build_object('ok', true, 'token', v_token, 'contact', private.access_contact(a),
    'minor', private.access_minor(a.birth_date),
    'athletes', (select jsonb_agg(split_part(x.full_name, ' ', 1) order by x.full_name) from public.athletes x where x.id = any (v_ids)),
    'cpf_missing', exists (select 1 from public.athletes x where x.id = any (v_ids) and length(private.reenroll_digits(
      case when private.access_minor(x.birth_date) then x.parent_cpf else x.cpf end)) <> 11));
end $$;

-- Quem ainda não tem acesso, agrupado por WhatsApp; e os acessos dos últimos 30 dias, com desfazer
create or replace function public.access_panel() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.access_staff() then raise exception 'Seu perfil não vê os acessos.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.full_name, 'team', t.name, 'minor', private.access_minor(a.birth_date),
        'contact', private.access_contact(a),
        'cpf_ok', length(private.reenroll_digits(case when private.access_minor(a.birth_date) then a.parent_cpf else a.cpf end)) = 11,
        'last_link', (select jsonb_build_object('at', k.created_at, 'by', k.created_name,
            'state', case when k.claimed_by is not null then 'usado' when k.revoked_reason = 'tentativas' then 'bloqueado'
              when k.revoked_at is not null then 'trocado' when k.expires_at < now() then 'expirado' else 'enviado' end)
          from private.access_links k where a.id = any (k.athlete_ids) order by k.created_at desc limit 1))
      order by t.name, a.full_name)
      from public.athletes a left join public.teams t on t.id = a.team_id
      where a.is_active is true and not exists (select 1 from public.v2_athlete_access x where x.athlete_id = a.id)), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', a.full_name, 'email', g.email, 'method', g.method,
        'sent_by', g.sent_by_name, 'at', g.created_at, 'undone', g.undone_at is not null) order by g.created_at desc)
      from public.v2_access_log g join public.athletes a on a.id = g.athlete_id
      where g.created_at > now() - interval '30 days'), '[]'::jsonb));
end $$;

-- Desfazer: tira o acesso, bloqueia esta conta para este atleta (nos dois caminhos) e tira o link do ar
create or replace function public.access_undo(p_log bigint) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare g public.v2_access_log; v_name text;
begin
  if not private.access_staff() then raise exception 'Seu perfil não desfaz acessos.' using errcode = '42501'; end if;
  select * into g from public.v2_access_log where id = p_log for update;
  if g.id is null or g.undone_at is not null then raise exception 'Este acesso já foi desfeito.' using errcode = 'P0001'; end if;
  select coalesce(nullif(btrim(p.full_name), ''), 'Equipe') into v_name from public.profiles p where p.id = (select auth.uid());
  delete from public.v2_athlete_access where user_id = g.user_id and athlete_id = g.athlete_id;
  insert into private.access_blocks(user_id, athlete_id) values (g.user_id, g.athlete_id) on conflict do nothing;
  if g.link_id is not null then
    update private.access_links set revoked_at = coalesce(revoked_at, now()), revoked_reason = coalesce(revoked_reason, 'desfeito') where id = g.link_id;
  end if;
  update public.v2_access_log set undone_at = now(), undone_name = coalesce(v_name, 'Equipe') where id = g.id;
  return jsonb_build_object('ok', true);
end $$;

-- ─── Permissões ───
revoke all on function private.access_minor(date), private.access_cpf_ok(public.athletes, text), private.access_google_email(),
  private.access_link_hash(text), private.access_link_state(private.access_links), private.access_candidates(private.access_links),
  private.access_locked(), private.access_staff(), private.access_contact(public.athletes) from public, anon, authenticated;
revoke all on function public.access_status(text), public.access_confirm(text, text), public.access_link_create(uuid[]),
  public.access_panel(), public.access_undo(bigint) from public, anon;
grant execute on function public.access_status(text), public.access_confirm(text, text), public.access_link_create(uuid[]),
  public.access_panel(), public.access_undo(bigint) to authenticated;

commit;
