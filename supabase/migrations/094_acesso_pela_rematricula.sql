-- 094 · Rematrícula confirmada libera a Área do Atleta sozinha.
--   Quem tem a rematrícula de 2027 confirmada (taxa paga e pendência de 2026 liberada: confirmed_at) e atleta ativo
--   fica pré-autorizado. O vínculo nasce no primeiro login com Google (a conta precisa existir para ser ligada):
--   * Conta Google com o e-mail do cadastro (do atleta adulto; do responsável, se menor): entra direto, sem CPF.
--     Vai junto com v2_claim_pending_access, que o login já chama antes de decidir a rota.
--   * Qualquer outra conta Google: CPF + data de nascimento do atleta (menor: CPF do responsável).
--     Nada é revelado antes de conferir; 5 erros em 30 minutos travam a conta (mesmo limite da 084).
--   "Desfazer" no Huddle (access_blocks) vale também para os dois caminhos novos.
--   Fora da rematrícula confirmada nada muda: link pelo WhatsApp e e-mail do cadastro continuam pedindo o CPF (084).
begin;

-- Novos jeitos de entrar no registro de acessos do Huddle
alter table public.v2_access_log drop constraint if exists v2_access_log_method_check;
alter table public.v2_access_log add constraint v2_access_log_method_check
  check (method in ('email', 'link', 'rematricula', 'cpf_nascimento'));

-- Rematrícula do ciclo confirmada e atleta ativo
create or replace function private.access_reenrolled(p_athlete uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reenrollments r join public.athletes a on a.id = r.athlete_id
    where r.athlete_id = p_athlete and r.season = private.reenroll_season() and r.status = 'concluida'
      and r.confirmed_at is not null and a.is_active is true)
$$;

-- Liga sem perguntar nada: rematrícula confirmada + conta Google com o e-mail do cadastro
create or replace function private.access_claim_reenrolled() returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_email text := private.access_google_email(); v_n integer := 0; r public.athletes;
begin
  if v_uid is null or v_email is null then return 0; end if;
  for r in select a.* from public.athletes a
    where a.is_active is true and private.access_reenrolled(a.id)
      and lower(btrim(case when private.access_minor(a.birth_date) then a.parent_email else a.email end)) = v_email
      and not exists (select 1 from public.v2_athlete_access x where x.user_id = v_uid and x.athlete_id = a.id)
      and not exists (select 1 from private.access_blocks b where b.user_id = v_uid and b.athlete_id = a.id)
  loop
    insert into public.v2_athlete_access(user_id, athlete_id, relation)
      values (v_uid, r.id, case when private.access_minor(r.birth_date) then 'guardian' else 'self' end)
      on conflict (user_id, athlete_id) do nothing;
    if found then
      insert into public.v2_access_log(athlete_id, user_id, email, method) values (r.id, v_uid, v_email, 'rematricula');
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

-- O login já chama esta função antes de decidir a rota: passa a ligar também a rematrícula confirmada.
-- Corpo da matrícula v2 (058) sem mudança.
create or replace function public.v2_claim_pending_access()
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text;
  v_n integer := 0;
  r record;
begin
  if v_uid is null then return 0; end if;
  select lower(u.email) into v_email from auth.users u
  where u.id = v_uid and u.email_confirmed_at is not null
    and exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'google');
  if v_email is null then return 0; end if;

  for r in
    select e.id, e.athlete_id, a.birth_date
    from public.enrollments e join public.athletes a on a.id = e.athlete_id
    where e.google_email = v_email and e.status = 'paid' and a.is_active is true
    for update of e
  loop
    -- A relação precisa bater com a idade (regra de private.v2_portal_link): adulto = self, menor = guardian.
    insert into public.v2_athlete_access(user_id, athlete_id, relation)
    values (v_uid, r.athlete_id,
      case when r.birth_date is not null and r.birth_date <= (current_date - interval '18 years')::date then 'self' else 'guardian' end)
    on conflict (user_id, athlete_id) do nothing;
    if found then v_n := v_n + 1; end if;
    update public.enrollments set access_claimed_at = coalesce(access_claimed_at, now()), updated_at = now() where id = r.id;
  end loop;
  return v_n + private.access_claim_reenrolled();
end $$;

-- Qualquer conta Google: CPF + data de nascimento do atleta, só para rematrícula confirmada
create or replace function public.access_identify(p_cpf text, p_birth date) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_d text := private.reenroll_digits(p_cpf); v_email text; v_n int := 0; v_names text[] := '{}'; r public.athletes;
begin
  if v_uid is null then raise exception 'Entre com sua conta Google.' using errcode = '42501'; end if;
  if not exists (select 1 from auth.identities i where i.user_id = v_uid and i.provider = 'google') then
    raise exception 'Entre com sua conta Google.' using errcode = '42501';
  end if;
  if private.access_locked() then
    return jsonb_build_object('ok', false, 'error', 'Muitas tentativas sem sucesso. Aguarde 30 minutos e tente de novo, ou fale com a secretaria da Apollo.');
  end if;
  select coalesce(u.email, '') into v_email from auth.users u where u.id = v_uid;

  if length(v_d) = 11 and p_birth is not null then
    for r in select a.* from public.athletes a
      where a.is_active is true and a.birth_date = p_birth and private.access_cpf_ok(a, v_d) and private.access_reenrolled(a.id)
        and not exists (select 1 from public.v2_athlete_access x where x.user_id = v_uid and x.athlete_id = a.id)
        and not exists (select 1 from private.access_blocks b where b.user_id = v_uid and b.athlete_id = a.id)
    loop
      insert into public.v2_athlete_access(user_id, athlete_id, relation)
        values (v_uid, r.id, case when private.access_minor(r.birth_date) then 'guardian' else 'self' end)
        on conflict (user_id, athlete_id) do nothing;
      insert into public.v2_access_log(athlete_id, user_id, email, method) values (r.id, v_uid, lower(v_email), 'cpf_nascimento');
      v_n := v_n + 1; v_names := v_names || split_part(r.full_name, ' ', 1);
    end loop;
  end if;

  insert into private.access_attempts(user_id, link_id, ok) values (v_uid, null, v_n > 0);
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'Não encontramos rematrícula confirmada com esse CPF e essa data de nascimento. Confira e tente de novo, ou fale com a secretaria da Apollo.');
  end if;
  return jsonb_build_object('ok', true, 'linked', v_n, 'names', to_jsonb(v_names));
end $$;

-- Huddle: quem está sem acesso agora diz se já tem a rematrícula confirmada (entra sozinho na reunião de janeiro)
create or replace function public.access_panel() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.access_staff() then raise exception 'Seu perfil não vê os acessos.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.full_name, 'team', t.name, 'minor', private.access_minor(a.birth_date),
        'contact', private.access_contact(a),
        'cpf_ok', length(private.reenroll_digits(case when private.access_minor(a.birth_date) then a.parent_cpf else a.cpf end)) = 11,
        'reenrolled', private.access_reenrolled(a.id),
        'birth_ok', a.birth_date is not null,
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

revoke all on function private.access_reenrolled(uuid), private.access_claim_reenrolled() from public, anon, authenticated;
revoke all on function public.access_identify(text, date) from public, anon;
grant execute on function public.access_identify(text, date) to authenticated;
revoke all on function public.v2_claim_pending_access() from public, anon;
grant execute on function public.v2_claim_pending_access() to authenticated;
revoke all on function public.access_panel() from public, anon;
grant execute on function public.access_panel() to authenticated;

commit;
