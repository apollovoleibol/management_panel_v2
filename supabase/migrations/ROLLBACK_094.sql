-- Desfaz a 094: volta o login e o painel de acesso como na 058/084.
-- Vínculos já criados ficam (tire no Huddle com "Desfazer"); o registro deles passa a contar como "e-mail".
begin;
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
  return v_n;
end $$;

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

drop function if exists public.access_identify(text, date);
drop function if exists private.access_claim_reenrolled();
drop function if exists private.access_reenrolled(uuid);
update public.v2_access_log set method = 'email' where method in ('rematricula', 'cpf_nascimento');
alter table public.v2_access_log drop constraint if exists v2_access_log_method_check;
alter table public.v2_access_log add constraint v2_access_log_method_check check (method in ('email', 'link'));
commit;
