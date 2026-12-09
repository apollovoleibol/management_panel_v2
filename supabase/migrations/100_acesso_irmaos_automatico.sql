-- 100 · Irmãos entram juntos pelo CPF + data de nascimento
-- Depois que o CPF e a data de nascimento de um atleta conferem, os outros atletas ativos com rematrícula confirmada
-- ligados ao mesmo CPF (responsável de menores, ou o próprio adulto) entram na mesma conta, sem digitar de novo.
-- Rollback: ROLLBACK_100.sql
begin;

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
    -- Irmãos: o mesmo CPF (do responsável, ou do próprio adulto) liga também os outros atletas ativos com rematrícula
    -- confirmada, sem pedir a data de nascimento de cada um. Só depois de uma data de nascimento ter conferido.
    if v_n > 0 then
      for r in select a.* from public.athletes a
        where a.is_active is true and private.access_cpf_ok(a, v_d) and private.access_reenrolled(a.id)
          and not exists (select 1 from public.v2_athlete_access x where x.user_id = v_uid and x.athlete_id = a.id)
          and not exists (select 1 from private.access_blocks b where b.user_id = v_uid and b.athlete_id = a.id)
        order by a.full_name
      loop
        insert into public.v2_athlete_access(user_id, athlete_id, relation)
          values (v_uid, r.id, case when private.access_minor(r.birth_date) then 'guardian' else 'self' end)
          on conflict (user_id, athlete_id) do nothing;
        insert into public.v2_access_log(athlete_id, user_id, email, method) values (r.id, v_uid, lower(v_email), 'cpf_nascimento');
        v_n := v_n + 1; v_names := v_names || split_part(r.full_name, ' ', 1);
      end loop;
    end if;
  end if;

  insert into private.access_attempts(user_id, link_id, ok) values (v_uid, null, v_n > 0);
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'Não encontramos rematrícula confirmada com esse CPF e essa data de nascimento. Confira e tente de novo, ou fale com a secretaria da Apollo.');
  end if;
  return jsonb_build_object('ok', true, 'linked', v_n, 'names', to_jsonb(v_names));
end $$;

commit;
