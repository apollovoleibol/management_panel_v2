-- 099 · Entrada por código de e-mail no Atleta Apollo
-- O código enviado ao e-mail prova que a pessoa é dona dele, como o Google. As funções de acesso só reconheciam a
-- identidade 'google'; agora aceitam também 'email' (sempre com e-mail confirmado). O painel da equipe continua só
-- com Google (conferido no navegador, js/auth.js). Rollback: ROLLBACK_099.sql
begin;

create or replace function private.access_google_email() returns text
language sql stable security definer set search_path = '' as $$
  select lower(u.email) from auth.users u
  where u.id = (select auth.uid()) and u.email_confirmed_at is not null
    and exists (select 1 from auth.identities i where i.user_id = u.id and i.provider in ('google', 'email'))
$$;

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
    and exists (select 1 from auth.identities i where i.user_id = u.id and i.provider in ('google', 'email'));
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

create or replace function public.access_identify(p_cpf text, p_birth date) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_d text := private.reenroll_digits(p_cpf); v_email text; v_n int := 0; v_names text[] := '{}'; r public.athletes;
begin
  if v_uid is null then raise exception 'Entre para continuar.' using errcode = '42501'; end if;
  if not exists (select 1 from auth.identities i where i.user_id = v_uid and i.provider in ('google', 'email')) then
    raise exception 'Entre para continuar.' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users u where u.id = v_uid and u.email_confirmed_at is not null) then
    raise exception 'Entre para continuar.' using errcode = '42501';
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

commit;
