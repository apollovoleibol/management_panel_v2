-- 069 · Taxa de rematrícula por Pix do Asaas e controle de pendências de 2026
--
-- NÃO APLICADA EM PRODUÇÃO. Troca o envio de comprovante Pix pelo pagamento da taxa (R$ 40,00) por uma cobrança Pix do Asaas
-- (função reenroll-pay), e só confirma a rematrícula de quem não tem pendência de 2026.
--   * A taxa paga pelo Asaas grava fee_status = 'aprovado' (fee_path = 'asaas:<id>', fee_name = 'Pix Asaas <id>'), então tudo o que já
--     depende do pagamento (etapas, conclusão, painel) continua valendo sem mudança.
--   * Pendências de 2026: debt_status 'pendente' (padrão) ou 'liberado', definido pela administração e pelo financeiro no Huddle
--     (reenroll_staff_debt). A rematrícula só fica CONFIRMADA (confirmed_at) com a taxa paga E a pendência liberada.
--   * A virada de ciclo (season_rollover) passa a mover só atletas com rematrícula confirmada.
--   * O envio de comprovante (reenroll_upload_slot, reenroll_attach_fee) é desligado.
begin;

alter table public.reenrollments
  add column if not exists asaas_payment_id text,
  add column if not exists fee_paid_at timestamptz,
  add column if not exists debt_status text not null default 'pendente',
  add column if not exists debt_note text,
  add column if not exists debt_reviewed_at timestamptz,
  add column if not exists debt_reviewed_by text,
  add column if not exists confirmed_at timestamptz;
alter table public.reenrollments drop constraint if exists reenrollments_debt_status_check;
alter table public.reenrollments add constraint reenrollments_debt_status_check check (debt_status in ('pendente', 'liberado'));

create or replace function private.reenroll_fee_cents() returns integer language sql immutable set search_path = '' as $$ select 4000 $$;

-- Confirmada = taxa paga e pendência de 2026 liberada
create or replace function private.reenroll_confirm_sync() returns trigger language plpgsql set search_path = '' as $$
begin
  new.confirmed_at := case when new.fee_status = 'aprovado' and new.debt_status = 'liberado'
    then coalesce(case when tg_op = 'UPDATE' then old.confirmed_at end, now()) else null end;
  return new;
end $$;
drop trigger if exists reenroll_confirm_sync on public.reenrollments;
create trigger reenroll_confirm_sync before insert or update on public.reenrollments
  for each row execute function private.reenroll_confirm_sync();

-- ─── Pagamento da taxa (chamado só pela função reenroll-pay, com a chave de serviço) ───
create or replace function public.reenroll_pay_context(p_token text, p_athlete uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare r public.reenrollments; c jsonb;
begin
  perform private.reenroll_require(p_token, p_athlete);
  r := private.reenroll_row(p_athlete);
  if r.id is null then raise exception 'Rematrícula não encontrada.' using errcode = 'P0001'; end if;
  c := r.contract_data -> 'contratante';
  return jsonb_build_object('reenrollment_id', r.id, 'status', r.status, 'fee_status', r.fee_status, 'fee_paid_at', r.fee_paid_at,
    'asaas_payment_id', r.asaas_payment_id, 'debt_status', r.debt_status, 'debt_note', r.debt_note, 'confirmed', r.confirmed_at is not null,
    'fee_cents', private.reenroll_fee_cents(), 'ready', ((r.steps ? 'termos') and r.contract_data is not null),
    'athlete_name', (select a.full_name from public.athletes a where a.id = p_athlete),
    'payer', jsonb_build_object('name', c ->> 'name', 'cpf', c ->> 'cpf', 'email', c ->> 'email', 'phone', c ->> 'phone'));
end $$;

create or replace function public.reenroll_pay_attach(p_athlete uuid, p_payment_id text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.reenrollments set asaas_payment_id = left(p_payment_id, 80), updated_at = now()
   where athlete_id = p_athlete and season = private.reenroll_season() and fee_status <> 'aprovado';
end $$;

create or replace function public.reenroll_pay_paid(p_athlete uuid, p_payment_id text, p_value_cents integer) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare r public.reenrollments;
begin
  select * into r from public.reenrollments where athlete_id = p_athlete and season = private.reenroll_season() for update;
  if r.id is null or r.asaas_payment_id is distinct from p_payment_id then
    raise exception 'Pagamento não pertence a esta rematrícula.' using errcode = 'P0001';
  end if;
  if p_value_cents < private.reenroll_fee_cents() then
    raise exception 'Valor pago menor que a taxa de rematrícula.' using errcode = 'P0001';
  end if;
  if r.fee_status <> 'aprovado' then
    update public.reenrollments set fee_status = 'aprovado', fee_path = 'asaas:' || p_payment_id, fee_name = 'Pix Asaas ' || p_payment_id,
      fee_mime = 'asaas', fee_uploaded_at = now(), fee_reviewed_at = now(), fee_reviewed_by = 'Asaas', fee_note = null, fee_paid_at = now(),
      steps = steps || jsonb_build_object('pagamento', now()), updated_at = now()
     where id = r.id returning * into r;
  end if;
  return jsonb_build_object('ok', true, 'confirmed', r.confirmed_at is not null);
end $$;

-- ─── Pendências de 2026 (administração e financeiro) ───
create or replace function public.reenroll_staff_debt(p_athlete uuid, p_action text, p_note text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare r public.reenrollments; v_who text;
begin
  if private.reenroll_staff_role() not in ('admin', 'finance') then
    raise exception 'Somente a administração e o financeiro controlam as pendências de 2026.' using errcode = '42501';
  end if;
  select * into r from public.reenrollments where athlete_id = p_athlete and season = private.reenroll_season() for update;
  if r.id is null then raise exception 'Rematrícula não encontrada.' using errcode = 'P0001'; end if;
  select coalesce(p.full_name, p.email) into v_who from public.profiles p where p.id = (select auth.uid());
  if p_action = 'clear' then
    update public.reenrollments set debt_status = 'liberado', debt_note = nullif(btrim(coalesce(p_note, '')), ''), debt_reviewed_at = now(),
      debt_reviewed_by = coalesce(v_who, 'Equipe Apollo'), updated_at = now() where id = r.id;
  elsif p_action = 'block' then
    update public.reenrollments set debt_status = 'pendente', debt_note = left(nullif(btrim(coalesce(p_note, '')), ''), 300), debt_reviewed_at = now(),
      debt_reviewed_by = coalesce(v_who, 'Equipe Apollo'), updated_at = now() where id = r.id;
  else
    raise exception 'Ação desconhecida.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.reenroll_confirmation_panel(p_season smallint default 2027) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.reenroll_staff_role() not in ('admin', 'finance') then
    raise exception 'Somente a administração e o financeiro veem os pagamentos da rematrícula.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('athlete_id', r.athlete_id, 'fee_status', r.fee_status, 'fee_name', r.fee_name, 'fee_paid_at', r.fee_paid_at,
      'asaas_payment_id', r.asaas_payment_id, 'debt_status', r.debt_status, 'debt_note', r.debt_note, 'debt_reviewed_by', r.debt_reviewed_by,
      'debt_reviewed_at', r.debt_reviewed_at, 'confirmed_at', r.confirmed_at)) from public.reenrollments r where r.season = p_season), '[]'::jsonb);
end $$;

-- ─── Fim do envio de comprovante ───
create or replace function public.reenroll_upload_slot(p_token text, p_athlete uuid, p_ext text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  raise exception 'A taxa da rematrícula agora é paga por Pix do Asaas na própria página.' using errcode = 'P0001';
end $$;
create or replace function public.reenroll_attach_fee(p_token text, p_athlete uuid, p_path text, p_name text, p_mime text, p_size integer) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  raise exception 'A taxa da rematrícula agora é paga por Pix do Asaas na própria página.' using errcode = 'P0001';
end $$;

-- ─── Formulário: devolve se a rematrícula está confirmada e a situação da pendência de 2026 ───
create or replace function public.reenroll_get(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[] := private.reenroll_session_ids(p_token);
begin
  if cardinality(v_ids) = 0 then
    raise exception 'Sua sessão expirou. Identifique-se novamente para continuar.' using errcode = 'P0001', hint = 'session';
  end if;
  return jsonb_build_object(
    'season', private.reenroll_season(),
    'regulation', private.reenroll_regulation(),
    'contract', private.reenroll_contract(),
    'expires_at', (select s.expires_at from private.reenroll_sessions s where s.token_hash = private.reenroll_hash(p_token)),
    'athletes', (select jsonb_agg(jsonb_build_object(
      'id', a.id,
      'minor', private.reenroll_is_minor(a.birth_date),
      'team', jsonb_build_object('id', t.id, 'name', t.name),
      'data', jsonb_build_object('full_name', a.full_name, 'cpf', private.reenroll_fmt_cpf(a.cpf), 'rg', a.rg,
        'birth_date', a.birth_date, 'email', a.email, 'phone', private.reenroll_fmt_phone(a.phone),
        'emergency_contact', a.emergency_contact, 'parent_name', a.parent_name,
        'parent_cpf', private.reenroll_fmt_cpf(a.parent_cpf), 'parent_rg', a.parent_rg,
        'parent_phone', private.reenroll_fmt_phone(a.parent_phone), 'parent_email', a.parent_email, 'position', a.position),
      'reenrollment', case when r.id is null then null else jsonb_build_object(
        'status', r.status, 'steps', r.steps, 'team_2027_id', r.team_2027_id, 'team_note', r.team_note, 'offer_key', r.offer_key,
        'train_days', to_jsonb(r.train_days), 'position', r.position,
        'cadastro', r.submitted -> 'cadastro', 'confirmed', to_jsonb(r.confirmed_fields),
        -- Anamnese salva e rascunho voltam ao formulário só para a família (sessão validada acima)
        'saude', r.submitted -> 'saude', 'saude_draft', r.drafts -> 'saude',
        -- Endereço digitado NESTA rematrícula (o antigo, da ficha, nunca volta ao navegador)
        'endereco', private.reenroll_addr(r.submitted -> 'endereco'),
        'contract_version', r.contract_version, 'contract_hash', r.contract_hash, 'image_consent', r.image_consent,
        'contract_at', r.consents ->> 'contrato',
        'fee', jsonb_build_object('status', r.fee_status, 'name', r.fee_name, 'uploaded_at', r.fee_uploaded_at, 'note', r.fee_note, 'reviewed_at', r.fee_reviewed_at),
        'enrollment_confirmed', (r.confirmed_at is not null), 'debt_status', r.debt_status, 'debt_note', r.debt_note,
        'completed_at', r.completed_at, 'declined_at', r.declined_at, 'decline_reason', r.decline_reason) end
    ) order by a.full_name)
      from public.athletes a
      left join public.teams t on t.id = a.team_id
      left join public.reenrollments r on r.athlete_id = a.id and r.season = private.reenroll_season()
      where a.id = any (v_ids)),
    'teams', (select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name) from public.teams t where t.is_active is true),
    'offers', (select jsonb_agg(jsonb_build_object('key', o.key, 'team_id', o.team_id, 'label', o.label, 'location', o.location, 'days', o.days,
        'time', o.time_label, 'freq', o.freq, 'fee_cents', o.fee_cents, 'note', o.note,
        'day_options', to_jsonb(o.day_options), 'day_pick', o.day_pick, 'vagas', private.reenroll_vagas(o),
        'competitive', coalesce(t.competitive, false)) order by o.sort)
      from public.reenroll_offers o left join public.teams t on t.id = o.team_id where o.is_active and o.season = private.reenroll_season())
  );
end $$;

-- ─── Virada de ciclo: só move quem tem a rematrícula confirmada ───
create or replace function public.season_rollover(p_season smallint, p_apply boolean default false, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_grades jsonb; v_inactive jsonb; v_blocked jsonb; v_nogrid jsonb; v_moves jsonb; v_hidden jsonb; v_summary jsonb; v_n_grades int := 0; v_n_inactive int := 0; v_n_moves int := 0;
begin
  if not (public.is_admin() or session_user in ('postgres', 'supabase_admin')) then
    raise exception 'Somente a administração executa a virada de ciclo.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.seasons where year = p_season) then
    raise exception 'O ciclo % não existe.', p_season using errcode = 'P0001';
  end if;
  if p_apply and not p_force and private.current_season_year() < p_season then
    raise exception 'O ciclo % ainda não começou. Rode o ensaio (sem aplicar) ou use p_force = true.', p_season using errcode = 'P0001';
  end if;

  -- 1. Equipes cuja grade muda (a do ciclo é diferente da atual de teams)
  select coalesce(jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name) order by t.name), '[]'::jsonb) into v_grades
    from public.teams t join public.team_season_schedules s on s.team_id = t.id and s.season = p_season and s.active
   where t.training_schedule is distinct from s.schedule;
  -- 2. Equipes sem treinos no ciclo: inativam as que ficam sem atleta ativo; as demais ficam bloqueadas (com a contagem)
  create temporary table if not exists pg_temp.rollover_stay (team_id uuid, n int) on commit drop;
  truncate pg_temp.rollover_stay;
  insert into pg_temp.rollover_stay
    select t.id, (select count(*) from public.athletes a where a.team_id = t.id and a.is_active is not false
                    and not exists (select 1 from public.reenrollments r where r.athlete_id = a.id and r.season = p_season and r.status = 'concluida' and r.confirmed_at is not null
                                      and r.team_2027_id is not null and r.team_2027_id is distinct from a.team_id))::int
      from public.teams t join public.team_season_schedules s on s.team_id = t.id and s.season = p_season and not s.active
     where t.is_active is true;
  select coalesce(jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name) order by t.name), '[]'::jsonb) into v_inactive
    from public.teams t join pg_temp.rollover_stay x on x.team_id = t.id where x.n = 0;
  select coalesce(jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name, 'athletes', x.n) order by t.name), '[]'::jsonb) into v_blocked
    from public.teams t join pg_temp.rollover_stay x on x.team_id = t.id where x.n > 0;
  select coalesce(jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name) order by t.name), '[]'::jsonb) into v_nogrid
    from public.teams t
   where t.is_active is true and jsonb_typeof(t.training_schedule) = 'array' and jsonb_array_length(t.training_schedule) > 0
     and not exists (select 1 from public.team_season_schedules s where s.team_id = t.id and s.season = p_season);
  -- 3. Atletas que mudam de equipe
  select coalesce(jsonb_agg(jsonb_build_object('athlete_id', a.id, 'from_team', a.team_id, 'to_team', r.team_2027_id) order by a.id), '[]'::jsonb) into v_moves
    from public.athletes a join public.reenrollments r on r.athlete_id = a.id and r.season = p_season and r.status = 'concluida' and r.confirmed_at is not null
   where a.is_active is not false and r.team_2027_id is not null and r.team_2027_id is distinct from a.team_id;
  -- 4. Equipes do ciclo ainda fora do agendamento
  select coalesce(jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name) order by t.name), '[]'::jsonb) into v_hidden
    from public.teams t join public.team_season_schedules s on s.team_id = t.id and s.season = p_season and s.active
   where t.is_active is true and t.available_for_booking is false;

  v_n_grades := jsonb_array_length(v_grades); v_n_inactive := jsonb_array_length(v_inactive); v_n_moves := jsonb_array_length(v_moves);

  if p_apply then
    update public.teams t set training_schedule = s.schedule
      from public.team_season_schedules s
     where s.team_id = t.id and s.season = p_season and s.active and t.training_schedule is distinct from s.schedule;
    update public.teams t set is_active = false from pg_temp.rollover_stay x where x.team_id = t.id and x.n = 0 and t.is_active is true;
    update public.athletes a set team_id = r.team_2027_id
      from public.reenrollments r
     where r.athlete_id = a.id and r.season = p_season and r.status = 'concluida' and r.confirmed_at is not null
       and a.is_active is not false and r.team_2027_id is not null and r.team_2027_id is distinct from a.team_id;
  end if;

  v_summary := jsonb_build_object('season', p_season, 'applied', p_apply, 'grades', v_grades, 'inactivated', v_inactive,
    'inactivation_blocked', v_blocked, 'teams_without_cycle_grade', v_nogrid, 'athletes_moved', v_moves, 'hidden_from_booking', v_hidden,
    'counts', jsonb_build_object('grades', v_n_grades, 'inactivated', v_n_inactive, 'inactivation_blocked', jsonb_array_length(v_blocked), 'teams_without_cycle_grade', jsonb_array_length(v_nogrid), 'athletes_moved', v_n_moves, 'hidden_from_booking', jsonb_array_length(v_hidden)));
  if p_apply then
    insert into public.season_rollovers (season, applied_by, summary) values (p_season, (select auth.uid()), v_summary);
  end if;
  return v_summary;
end $$;
revoke all on function public.season_rollover(smallint, boolean, boolean) from public, anon;
grant execute on function public.season_rollover(smallint, boolean, boolean) to authenticated;

-- ─── Permissões ───
revoke execute on function public.reenroll_pay_context(text, uuid), public.reenroll_pay_attach(uuid, text), public.reenroll_pay_paid(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.reenroll_pay_context(text, uuid), public.reenroll_pay_attach(uuid, text), public.reenroll_pay_paid(uuid, text, integer) to service_role;
revoke execute on function public.reenroll_staff_debt(uuid, text, text), public.reenroll_confirmation_panel(smallint) from public, anon;
grant execute on function public.reenroll_staff_debt(uuid, text, text), public.reenroll_confirmation_panel(smallint) to authenticated;

commit;
