-- 058 · Matrícula v2 (sem Tecnofit): registro da matrícula e vínculo automático de acesso
--
-- NÃO APLICADA EM PRODUÇÃO. Escrita e testada em PostgreSQL descartável (matricula-v2.test.mjs).
--
-- Desenho
--   * A matrícula é concluída por uma função de servidor (Edge Function `enroll`, chave de serviço), que
--     valida tudo, calcula o proporcional (_shared/enrollment-proration.mjs), cria a ficha do atleta e a
--     primeira cobrança. O navegador e o Apps Script nunca escrevem nesta tabela: sem privilégio para anon
--     nem authenticated, só leitura da equipe autorizada.
--   * O acesso à Área do atleta não pode ser gravado na matrícula, porque `v2_athlete_access` exige o
--     `user_id` e a conta Google só existe depois do primeiro login. A matrícula guarda o e-mail Google;
--     no primeiro login a própria pessoa chama `v2_claim_pending_access()`, que liga a conta ao atleta.
--   * O vínculo só nasce para conta autenticada pelo Google, com e-mail confirmado, igual ao e-mail da matrícula,
--     e **só depois de a primeira cobrança ser paga**: um gatilho marca a matrícula como paga quando o Asaas confirma.
--   * `enroll_commit` cria a ficha do atleta e a matrícula numa única transação; `enroll_rollback` desfaz se o Asaas falhar.
--     Ambas só para a chave de serviço (a função de servidor `enroll`).
begin;

create table if not exists public.enrollments (
  id uuid primary key default gen_random_uuid(),
  tryout_id uuid,                                           -- agendamento aprovado que originou a matrícula
  athlete_id uuid references public.athletes(id) on delete set null,
  team_id uuid references public.teams(id) on delete set null,
  status text not null default 'draft' check (status in ('draft','awaiting_payment','paid','canceled')),
  respondent text not null default 'self' check (respondent in ('self','guardian')),  -- quem matricula
  google_email text check (google_email is null or google_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and google_email = lower(google_email)),
  payer_cpf text,                                           -- CPF de quem paga (atleta adulto ou responsável)
  start_date date,                                          -- primeiro treino escolhido pela família
  quote jsonb,                                              -- conta do proporcional, congelada na hora do aceite
  first_cents integer check (first_cents is null or first_cents > 0),
  form jsonb not null default '{}'::jsonb check (jsonb_typeof(form) = 'object'),   -- rascunho das etapas
  contract_version text,
  contract_hash text check (contract_hash is null or contract_hash ~ '^[0-9a-f]{64}$'),
  accepted_at timestamptz,
  accepted_meta jsonb,                                      -- IP e navegador no aceite
  asaas_payment_id text unique,                             -- cobrança da primeira mensalidade (proporcional)
  access_claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- só se paga e se acessa depois do aceite do contrato e com data de início e valor definidos
  check (status in ('draft','canceled') or (accepted_at is not null and contract_hash is not null and start_date is not null
         and first_cents is not null and google_email is not null and athlete_id is not null))
);
create unique index if not exists enrollments_one_open_per_tryout on public.enrollments(tryout_id)
  where tryout_id is not null and status in ('draft','awaiting_payment','paid');
create index if not exists enrollments_email on public.enrollments(google_email) where access_claimed_at is null;
create index if not exists enrollments_athlete on public.enrollments(athlete_id);

alter table public.enrollments enable row level security;
revoke all on public.enrollments from anon, authenticated;
grant select on public.enrollments to authenticated;
drop policy if exists enrollments_staff_read on public.enrollments;
create policy enrollments_staff_read on public.enrollments for select to authenticated
  -- CPF de quem paga, e-mail e aceite não vão para o técnico (o técnico não vê CPF no cadastro de atletas).
  using (coalesce(private.v2_role(), '') in ('admin', 'finance', 'coordination', 'attendance')
         and private.v2_can('athletes', 'view') and (team_id is null or private.v2_team_scope(team_id)));

-- Liga a conta Google que acabou de entrar aos atletas matriculados com o mesmo e-mail.
-- Devolve quantos vínculos foram criados. Idempotente. Só vale para a própria pessoa autenticada.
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
revoke all on function public.v2_claim_pending_access() from public, anon;
grant execute on function public.v2_claim_pending_access() to authenticated;

-- Pagamento confirmado no Asaas → matrícula paga. O aviso do Asaas grava/atualiza billing_payments.
create or replace function private.enrollment_mark_paid() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('RECEIVED','CONFIRMED','RECEIVED_IN_CASH') then
    update public.enrollments set status = 'paid', updated_at = now()
      where asaas_payment_id = new.asaas_payment_id and status = 'awaiting_payment';
  end if;
  return new;
end $$;
drop trigger if exists enrollment_mark_paid on public.billing_payments;
create trigger enrollment_mark_paid after insert or update of status on public.billing_payments
  for each row execute function private.enrollment_mark_paid();

create table if not exists private.enroll_attempts (
  id bigserial primary key,
  tryout_id uuid,
  ip text,
  ok boolean not null,
  at timestamptz not null default now()
);
create index if not exists enroll_attempts_tryout on private.enroll_attempts(tryout_id, at);
create index if not exists enroll_attempts_ip on private.enroll_attempts(ip, at);

-- Limite de tentativas (30 minutos): por agendamento e por IP. Só a função de servidor chama.
create or replace function public.enroll_failures(p_tryout uuid, p_ip text)
returns jsonb language sql volatile security definer set search_path = '' as $$
  with _gc as (delete from private.enroll_attempts where at < now() - interval '1 day')
  select jsonb_build_object(
    'by_tryout', (select count(*) from private.enroll_attempts a where a.tryout_id = p_tryout and not a.ok and a.at > now() - interval '30 minutes'),
    'by_ip', (select count(*) from private.enroll_attempts a where p_ip is not null and a.ip = p_ip and not a.ok and a.at > now() - interval '30 minutes')) $$;
create or replace function public.enroll_record_attempt(p_tryout uuid, p_ip text, p_ok boolean)
returns void language sql volatile security definer set search_path = '' as $$
  insert into private.enroll_attempts(tryout_id, ip, ok) values (p_tryout, p_ip, p_ok) $$;
revoke all on function public.enroll_failures(uuid, text), public.enroll_record_attempt(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.enroll_failures(uuid, text), public.enroll_record_attempt(uuid, text, boolean) to service_role;

-- Cria a ficha do atleta e a matrícula juntas. Só colunas permitidas entram na ficha.
create or replace function public.enroll_commit(p_athlete jsonb, p_enrollment jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_tryout uuid := nullif(p_enrollment ->> 'tryout_id', '')::uuid;
  v_allowed constant text[] := array['team_id','full_name','cpf','rg','birth_date','email','address','phone','emergency_contact',
    'parent_name','parent_cpf','parent_rg','parent_phone','parent_email','training_days','height','weight','joined_at','terms_accepted','raw_form_data',
    'anamnesis_restrictions','anamnesis_pain','anamnesis_fainting','anamnesis_posture','anamnesis_lesion','anamnesis_surgery',
    'anamnesis_deficiency','anamnesis_other_activities','anamnesis_eating_habits','anamnesis_meals_per_day','anamnesis_personal_history',
    'anamnesis_continuous_illness','anamnesis_diagnostics','anamnesis_family_history','anamnesis_medications','anamnesis_observations'];
  v_clean jsonb; v_athlete uuid; v_enrollment uuid;
begin
  if v_tryout is null then raise exception 'Agendamento obrigatório.' using errcode = 'P0001'; end if;
  perform 1 from public.tryouts where id = v_tryout and athlete_id is null for update;
  if not found then raise exception 'Este agendamento já tem cadastro ou não existe.' using errcode = 'P0001'; end if;
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_clean from jsonb_each(p_athlete) as e(k, v) where k = any (v_allowed);
  -- Colunas explícitas: o que não vem no JSON usa o padrão da tabela (id, created_at, is_active...), nunca NULL.
  insert into public.athletes(team_id, full_name, cpf, rg, birth_date, email, address, phone, emergency_contact, parent_name, parent_cpf, parent_rg, parent_phone, parent_email, training_days, height, weight, joined_at, terms_accepted, raw_form_data, anamnesis_restrictions, anamnesis_pain, anamnesis_fainting, anamnesis_posture, anamnesis_lesion, anamnesis_surgery, anamnesis_deficiency, anamnesis_other_activities, anamnesis_eating_habits, anamnesis_meals_per_day, anamnesis_personal_history, anamnesis_continuous_illness, anamnesis_diagnostics, anamnesis_family_history, anamnesis_medications, anamnesis_observations)
    select r.team_id, r.full_name, r.cpf, r.rg, r.birth_date, r.email, r.address, r.phone, r.emergency_contact, r.parent_name, r.parent_cpf, r.parent_rg, r.parent_phone, r.parent_email, r.training_days, r.height, r.weight, r.joined_at, r.terms_accepted, r.raw_form_data, r.anamnesis_restrictions, r.anamnesis_pain, r.anamnesis_fainting, r.anamnesis_posture, r.anamnesis_lesion, r.anamnesis_surgery, r.anamnesis_deficiency, r.anamnesis_other_activities, r.anamnesis_eating_habits, r.anamnesis_meals_per_day, r.anamnesis_personal_history, r.anamnesis_continuous_illness, r.anamnesis_diagnostics, r.anamnesis_family_history, r.anamnesis_medications, r.anamnesis_observations
    from jsonb_populate_record(null::public.athletes, v_clean) r
    returning id into v_athlete;
  insert into public.enrollments(tryout_id, athlete_id, team_id, status, respondent, google_email, payer_cpf, start_date, quote, first_cents,
      form, contract_version, contract_hash, accepted_at, accepted_meta)
    values (v_tryout, v_athlete, (v_clean ->> 'team_id')::uuid, 'awaiting_payment', p_enrollment ->> 'respondent', lower(p_enrollment ->> 'google_email'),
      p_enrollment ->> 'payer_cpf', (p_enrollment ->> 'start_date')::date, p_enrollment -> 'quote', (p_enrollment ->> 'first_cents')::integer,
      coalesce(p_enrollment -> 'form', '{}'::jsonb), p_enrollment ->> 'contract_version', p_enrollment ->> 'contract_hash', now(), p_enrollment -> 'accepted_meta')
    returning id into v_enrollment;
  -- Status próprio: não dispara a passagem manual da migração 039 (TECNOFIT).
  update public.tryouts set athlete_id = v_athlete, status = 'ENROLLED', updated_at = now() where id = v_tryout;
  return jsonb_build_object('enrollment_id', v_enrollment, 'athlete_id', v_athlete);
end $$;

-- Desfaz uma matrícula cuja cobrança não pôde ser criada. Só antes de existir cobrança.
create or replace function public.enroll_rollback(p_enrollment uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare e public.enrollments;
begin
  select * into e from public.enrollments where id = p_enrollment and status = 'awaiting_payment' and asaas_payment_id is null for update;
  if not found then return false; end if;
  update public.tryouts set athlete_id = null, status = 'IN_REGISTRATION', updated_at = now() where id = e.tryout_id and athlete_id = e.athlete_id;
  delete from public.enrollments where id = e.id;
  delete from public.athletes where id = e.athlete_id;
  return true;
end $$;

revoke all on function public.enroll_commit(jsonb, jsonb), public.enroll_rollback(uuid) from public, anon, authenticated;
grant execute on function public.enroll_commit(jsonb, jsonb), public.enroll_rollback(uuid) to service_role;
revoke all on private.enroll_attempts from public, anon, authenticated;
grant all on public.enrollments to service_role;
grant usage on schema private to service_role;
grant all on private.enroll_attempts to service_role;
grant usage, select on sequence private.enroll_attempts_id_seq to service_role;

-- Novas ações na auditoria de cobrança (a lista é fechada por uma restrição, e erros de auditoria são silenciosos).
alter table public.billing_audit_log drop constraint if exists billing_audit_log_action_check;
alter table public.billing_audit_log add constraint billing_audit_log_action_check check(action in
 ('create','cancel','sync','create_blocked','withdraw_refused','package_purchase','package_activate','package_exit_request','package_exit_approve','package_exit_reject','package_blocked',
  'enroll','enroll_subscription_failed','enroll_subscription_deferred'));

commit;
