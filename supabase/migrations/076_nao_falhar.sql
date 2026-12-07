-- 076 · Fase 1 "não falhar": a taxa paga conclui a rematrícula sozinha, saúde do sistema e alertas para a administração
--
-- 1. Taxa da rematrícula paga pelo Asaas: o aviso de pagamento (webhook) grava public.billing_payments, mas a taxa só virava
--    "aprovada" quando a família estava com a tela aberta (função reenroll-pay). Agora um gatilho em billing_payments dá a baixa
--    na hora, e a rematrícula é concluída no servidor quando nenhuma etapa falta. Sem conclusão, o cadastro não era atualizado e a
--    mensalidade de 2027 não era gerada.
-- 2. public.ops_health(): o que a administração precisa ver para confiar nos números do dia (processos automáticos, avisos do
--    Asaas, cobranças com erro, rematrículas travadas, cadastros sem CPF de quem paga).
-- 3. Alerta no celular dos administradores (notifications → push-dispatch) quando aparece um problema novo, a cada 15 minutos.
begin;

-- ─── 1. Conclusão da rematrícula sem sessão (mesmo corpo da 062), usada pela família e pelo servidor ───
alter table public.reenrollments add column if not exists autofinish_error text;

create or replace function private.reenroll_finish_core(p_athlete uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare r public.reenrollments; a public.athletes; c jsonb; h jsonb; v_missing text[];
begin
  r := private.reenroll_row(p_athlete);
  if r.id is null then raise exception 'Rematrícula não encontrada.' using errcode = 'P0001'; end if;
  -- Família e servidor podem concluir ao mesmo tempo: o segundo espera o primeiro e encontra a rematrícula já concluída
  select * into r from public.reenrollments where id = r.id for update;
  if r.status = 'concluida' then return jsonb_build_object('ok', true, 'completed_at', r.completed_at); end if;
  if r.status = 'declinada' then raise exception 'Reabra a rematrícula para concluir.' using errcode = 'P0001'; end if;
  v_missing := private.reenroll_missing(r);
  if cardinality(v_missing) > 0 then
    raise exception 'Ainda falta: %', array_to_string(v_missing, ', ') using errcode = 'P0001', hint = 'missing';
  end if;
  select * into a from public.athletes where id = p_athlete;
  c := r.submitted -> 'cadastro'; h := r.submitted -> 'saude';

  update public.reenrollments set previous_data = jsonb_build_object(
      'full_name', a.full_name, 'cpf', a.cpf, 'rg', a.rg, 'birth_date', a.birth_date, 'email', a.email, 'phone', a.phone,
      'emergency_contact', a.emergency_contact, 'parent_name', a.parent_name, 'parent_cpf', a.parent_cpf, 'parent_rg', a.parent_rg,
      'parent_phone', a.parent_phone, 'parent_email', a.parent_email, 'address', a.address, 'height', a.height, 'weight', a.weight,
      'anamnesis', jsonb_build_object('restrictions', a.anamnesis_restrictions, 'pain', a.anamnesis_pain, 'fainting', a.anamnesis_fainting,
        'posture', a.anamnesis_posture, 'lesion', a.anamnesis_lesion, 'surgery', a.anamnesis_surgery, 'deficiency', a.anamnesis_deficiency,
        'other_activities', a.anamnesis_other_activities, 'eating_habits', a.anamnesis_eating_habits, 'meals_per_day', a.anamnesis_meals_per_day,
        'personal_history', a.anamnesis_personal_history, 'continuous_illness', a.anamnesis_continuous_illness,
        'diagnostics', a.anamnesis_diagnostics, 'family_history', a.anamnesis_family_history,
        'medications', a.anamnesis_medications, 'observations', a.anamnesis_observations))
    where id = r.id;

  update public.athletes set
    full_name = coalesce(private.reenroll_txt(c, 'full_name'), full_name),
    cpf = private.reenroll_fmt_cpf(nullif(c ->> 'cpf', '')),
    rg = private.reenroll_txt(c, 'rg'),
    birth_date = coalesce(nullif(c ->> 'birth_date', '')::date, birth_date),
    email = lower(private.reenroll_txt(c, 'email')),
    phone = private.reenroll_fmt_phone(c ->> 'phone'),
    emergency_contact = private.reenroll_txt(c, 'emergency_contact'),
    parent_name = private.reenroll_txt(c, 'parent_name'),
    parent_cpf = private.reenroll_fmt_cpf(c ->> 'parent_cpf'),
    parent_rg = private.reenroll_txt(c, 'parent_rg'),
    parent_phone = private.reenroll_fmt_phone(c ->> 'parent_phone'),
    parent_email = lower(private.reenroll_txt(c, 'parent_email')),
    address = private.reenroll_addr(r.submitted -> 'endereco'),
    height = h ->> 'estatura',
    weight = replace(h ->> 'peso', ',', '.'),
    anamnesis_restrictions = (h ->> 'q1_yn') || case when h ->> 'q1_yn' = 'Sim' then ': ' || (h ->> 'q1_text') else '' end,
    anamnesis_pain = (h ->> 'q2_yn') || case when h ->> 'q2_yn' = 'Sim' then ': ' || (h ->> 'q2_text') else '' end,
    anamnesis_fainting = h ->> 'q3',
    anamnesis_posture = (select string_agg(x, '|') from jsonb_array_elements_text(h -> 'q4') x),
    anamnesis_lesion = (h ->> 'q5_yn') || case when h ->> 'q5_yn' = 'Sim' then ': ' || (h ->> 'q5_text') else '' end,
    anamnesis_surgery = (h ->> 'q6_yn') || case when h ->> 'q6_yn' = 'Sim' then ': ' || (h ->> 'q6_text') else '' end,
    anamnesis_deficiency = (h ->> 'q7_yn') || case when h ->> 'q7_yn' = 'Sim' then ': ' || (h ->> 'q7_text') else '' end,
    anamnesis_other_activities = (h ->> 'q8_yn') || case when h ->> 'q8_yn' = 'Sim' then ': ' || (h ->> 'q8_text') else '' end,
    anamnesis_eating_habits = h ->> 'q9',
    anamnesis_meals_per_day = h ->> 'q9_1',
    anamnesis_personal_history = (select string_agg(x, '|') from jsonb_array_elements_text(h -> 'q10') x),
    anamnesis_continuous_illness = (h ->> 'q11_yn') || case when h ->> 'q11_yn' = 'Sim' then ': ' || (h ->> 'q11_text') else '' end,
    anamnesis_diagnostics = (select string_agg(x, '|') from jsonb_array_elements_text(h -> 'q12') x),
    anamnesis_family_history = (select string_agg(x, '|') from jsonb_array_elements_text(h -> 'q13') x),
    anamnesis_medications = (h ->> 'q14_yn') || case when h ->> 'q14_yn' = 'Sim' then ': ' || (h ->> 'q14_text') else '' end,
    anamnesis_observations = private.reenroll_txt(h, 'q15')
  where id = p_athlete;

  -- A posição informada fica na ficha do(a) atleta (base da composição da equipe no app do técnico)
  update public.athletes set position = r.position where id = p_athlete and r.position is not null;

  update public.reenrollments set status = 'concluida', completed_at = now(), updated_at = now(), autofinish_error = null
   where id = r.id returning * into r;
  return jsonb_build_object('ok', true, 'completed_at', r.completed_at);
end $$;

-- A família continua concluindo pela sessão; o corpo é o mesmo do servidor
create or replace function public.reenroll_finish(p_token text, p_athlete uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.reenroll_require(p_token, p_athlete);
  return private.reenroll_finish_core(p_athlete);
end $$;

-- Taxa paga + nenhuma etapa faltando + sem débito de 2026 bloqueando = conclui. Falha não desfaz o pagamento: fica registrada.
create or replace function private.reenroll_try_autofinish(p_athlete uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare r public.reenrollments;
begin
  select * into r from public.reenrollments where athlete_id = p_athlete and season = private.reenroll_season();
  if r.id is null or r.status <> 'em_andamento' or r.fee_status <> 'aprovado'
     or cardinality(private.reenroll_missing(r)) > 0 or private.reenroll_debt_blocked(p_athlete) then
    return false;
  end if;
  begin
    perform private.reenroll_finish_core(p_athlete);
    return true;
  exception when others then
    update public.reenrollments set autofinish_error = left(sqlerrm, 300), updated_at = now() where id = r.id;
    return false;
  end;
end $$;

-- Mesmo corpo da 069, mais a conclusão automática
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
  perform private.reenroll_try_autofinish(p_athlete);
  select * into r from public.reenrollments where id = r.id;
  return jsonb_build_object('ok', true, 'confirmed', r.confirmed_at is not null, 'finished', r.status = 'concluida');
end $$;

-- ─── Registro de falhas que as funções do servidor não conseguem resolver sozinhas (Pix sem QR Code, baixa que falhou) ───
create table if not exists public.ops_events (
  id bigserial primary key,
  kind text not null,
  ref text,
  detail text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists ops_events_open on public.ops_events (kind, created_at) where resolved_at is null;
alter table public.ops_events enable row level security;
revoke all on public.ops_events from public, anon, authenticated;
grant select, insert, update on public.ops_events to service_role;
grant usage, select on sequence public.ops_events_id_seq to service_role;

-- Aviso de pagamento do Asaas gravado (webhook) → baixa da taxa da rematrícula, sem depender da tela da família
create or replace function private.reenroll_fee_from_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.reenrollments;
begin
  if new.status is null or new.status not in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') then return new; end if;
  select * into r from public.reenrollments
   where asaas_payment_id = new.asaas_payment_id and fee_status <> 'aprovado' and season = private.reenroll_season();
  if r.id is null then return new; end if;
  begin
    perform public.reenroll_pay_paid(r.athlete_id, new.asaas_payment_id, coalesce(new.value_cents, 0));
  exception when others then
    insert into public.ops_events (kind, ref, detail) values ('reenroll_fee_sync_failed', r.id::text, left(sqlerrm, 300));
  end;
  return new;
end $$;
drop trigger if exists billing_payments_reenroll_fee on public.billing_payments;
create trigger billing_payments_reenroll_fee after insert or update of status, value_cents on public.billing_payments
  for each row execute function private.reenroll_fee_from_payment();

-- Quem já pagou antes desta migração: baixa e conclusão agora
do $$
declare p record; v_athlete uuid;
begin
  for p in select bp.asaas_payment_id, bp.value_cents, r.athlete_id from public.billing_payments bp
             join public.reenrollments r on r.asaas_payment_id = bp.asaas_payment_id and r.season = private.reenroll_season()
            where bp.status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') and r.fee_status <> 'aprovado' loop
    begin
      perform public.reenroll_pay_paid(p.athlete_id, p.asaas_payment_id, coalesce(p.value_cents, 0));
    exception when others then
      insert into public.ops_events (kind, ref, detail) values ('reenroll_fee_sync_failed', p.asaas_payment_id, left(sqlerrm, 300));
    end;
  end loop;
  for v_athlete in select athlete_id from public.reenrollments
                    where season = private.reenroll_season() and status = 'em_andamento' and fee_status = 'aprovado' loop
    perform private.reenroll_try_autofinish(v_athlete);
  end loop;
end $$;

-- ─── 2. Saúde do sistema ───
-- CPF de quem paga, pela mesma regra da geração da mensalidade (billing-reenroll.mjs, payerOf): com responsável, o dele
create or replace function private.ops_payer_doc_ok(a public.athletes) returns boolean
language sql immutable set search_path = '' as $$
  select length(regexp_replace(coalesce(case when btrim(coalesce(a.parent_name, '')) <> '' then a.parent_cpf else a.cpf end, ''), '\D', '', 'g')) = 11 $$;

-- Lista curta (até 20 nomes) para cada exceção
create or replace function private.ops_exceptions() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_season smallint := private.reenroll_season(); v jsonb := '[]'::jsonb; item jsonb;
begin
  -- Taxa paga, rematrícula não concluída (a conclusão automática falhou ou falta etapa)
  select jsonb_build_object('key', 'reenroll_paid_open', 'severity', 'bad', 'owner', 'Atendimento',
      'title', 'Rematrícula paga sem conclusão',
      'hint', 'A taxa foi paga, mas a rematrícula não foi concluída: o cadastro não é atualizado e a mensalidade de 2027 não é gerada',
      'count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('athlete_id', a.id, 'name', a.full_name,
        'detail', coalesce(r.autofinish_error, 'Falta: ' || array_to_string(private.reenroll_missing(r), ', ')),
        'since', r.fee_paid_at) order by r.fee_paid_at), '[]'::jsonb))
    into item
    from public.reenrollments r join public.athletes a on a.id = r.athlete_id
   where r.season = v_season and r.status = 'em_andamento' and r.fee_status = 'aprovado'
     and coalesce(r.fee_paid_at, r.updated_at) < now() - interval '10 minutes';
  v := v || jsonb_build_array(item);

  -- Pix da taxa pago no Asaas sem baixa na rematrícula (Pix gerado de novo e o antigo pago, ou baixa que falhou)
  select jsonb_build_object('key', 'reenroll_fee_unsynced', 'severity', 'bad', 'owner', 'Financeiro',
      'title', 'Taxa paga no Asaas sem baixa',
      'hint', 'O Asaas avisou o pagamento da taxa, mas a rematrícula continua sem pagamento',
      'count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('athlete_id', a.id, 'name', a.full_name,
        'detail', 'Pagamento ' || bp.asaas_payment_id, 'since', bp.paid_at_ts) order by bp.paid_at_ts), '[]'::jsonb))
    into item
    from public.billing_payments bp
    join public.reenrollments r on r.athlete_id = bp.athlete_id and r.season = v_season
    join public.athletes a on a.id = r.athlete_id
   where bp.kind = 'rematricula' and bp.status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') and r.fee_status <> 'aprovado'
     and bp.updated_at < now() - interval '10 minutes';
  v := v || jsonb_build_array(item);

  -- Geração da mensalidade de 2027 com erro ou incerta (billing-reenroll)
  select jsonb_build_object('key', 'billing_failed', 'severity', 'bad', 'owner', 'Financeiro',
      'title', 'Mensalidade de 2027 não gerada',
      'hint', 'A geração automática deu erro: corrija o cadastro e tente de novo em Mensalidades',
      'count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('athlete_id', a.id, 'name', a.full_name,
        'detail', r.billing_error, 'since', r.billing_at) order by r.billing_at), '[]'::jsonb))
    into item
    from public.reenrollments r join public.athletes a on a.id = r.athlete_id
   where r.season = v_season and r.billing_status in ('erro', 'incerto');
  v := v || jsonb_build_array(item);

  -- Rematrícula concluída que ainda vai gerar mensalidade, mas sem CPF válido de quem paga: a geração vai falhar
  select jsonb_build_object('key', 'payer_cpf_missing', 'severity', 'warn', 'owner', 'Atendimento',
      'title', 'Sem CPF de quem paga',
      'hint', 'Rematrícula concluída sem CPF válido do pagador: a mensalidade de 2027 não será gerada até corrigir o cadastro',
      'count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('athlete_id', a.id, 'name', a.full_name,
        'detail', case when btrim(coalesce(a.parent_name, '')) <> '' then 'CPF do responsável' else 'CPF do atleta' end,
        'since', r.completed_at) order by r.completed_at), '[]'::jsonb))
    into item
    from public.reenrollments r join public.athletes a on a.id = r.athlete_id
   where r.season = v_season and r.status = 'concluida' and r.billing_status is null and a.is_active is not false
     and not private.ops_payer_doc_ok(a);
  v := v || jsonb_build_array(item);

  -- Falhas registradas pelas funções do servidor (Pix sem QR Code, baixa da taxa que falhou), últimos 7 dias
  select jsonb_build_object('key', 'ops_events', 'severity', 'bad', 'owner', 'Administração',
      'title', 'Falhas registradas pelo servidor',
      'hint', 'Pix sem QR Code ou baixa automática que não deu certo, nos últimos 7 dias',
      'count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name',
        case e.kind when 'pix_empty' then 'Pix sem QR Code' when 'reenroll_fee_sync_failed' then 'Baixa da taxa falhou' else e.kind end,
        'detail', coalesce(e.ref, '') || case when e.detail is not null then ' · ' || e.detail else '' end, 'since', e.created_at)
        order by e.created_at desc), '[]'::jsonb))
    into item
    from public.ops_events e where e.resolved_at is null and e.created_at > now() - interval '7 days';
  v := v || jsonb_build_array(item);

  return v;
end $$;

create or replace function private.ops_snapshot() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_cron jsonb; v_hook jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('name', j.jobname, 'schedule', j.schedule, 'active', j.active,
      'last_start', d.start_time, 'last_status', d.status, 'last_message', left(d.return_message, 200),
      'failures_24h', (select count(*) from cron.job_run_details f where f.jobid = j.jobid and f.status = 'failed' and f.start_time > now() - interval '24 hours'))
      order by j.jobname), '[]'::jsonb)
    into v_cron
    from cron.job j
    left join lateral (select x.start_time, x.status, x.return_message from cron.job_run_details x where x.jobid = j.jobid order by x.start_time desc limit 1) d on true;
  select jsonb_build_object(
      'last_received_at', (select max(received_at) from public.billing_events),
      'stuck', (select count(*) from public.billing_events where processed_at is null and received_at < now() - interval '15 minutes'),
      'errors_24h', (select count(*) from public.billing_events where error is not null and received_at > now() - interval '24 hours'),
      'last_error', (select left(error, 200) from public.billing_events where error is not null order by received_at desc limit 1),
      'open_charges', (select count(*) from public.billing_payments where env = 'production' and status in ('PENDING', 'OVERDUE')),
      -- O Asaas avisa "vencida" no dia seguinte ao vencimento: pendente aqui 2 dias depois = aviso perdido
      'missed', (select count(*) from public.billing_payments where env = 'production' and status = 'PENDING' and due_date < current_date - 2))
    into v_hook;
  return jsonb_build_object('generated_at', now(), 'cron', v_cron, 'webhook', v_hook, 'exceptions', private.ops_exceptions());
end $$;

create or replace function public.ops_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(private.reenroll_staff_role(), '') not in ('admin', 'finance') then
    raise exception 'Somente a administração e o financeiro veem a saúde do sistema.' using errcode = '42501';
  end if;
  return private.ops_snapshot();
end $$;

-- Marca uma falha registrada como resolvida (administração e financeiro)
create or replace function public.ops_event_resolve(p_id bigint) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if coalesce(private.reenroll_staff_role(), '') not in ('admin', 'finance') then
    raise exception 'Somente a administração e o financeiro resolvem falhas.' using errcode = '42501';
  end if;
  update public.ops_events set resolved_at = now() where id = p_id and resolved_at is null;
end $$;

-- ─── 3. Alertas no celular da administração ───
-- Um alerta por problema novo (ou que cresceu); repete no máximo a cada 12 horas enquanto continuar; some quando resolvido.
create table if not exists private.ops_alert_state (
  key text primary key,
  last_count integer not null,
  last_sent_at timestamptz not null
);

create or replace function private.ops_alert_tick() returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare s jsonb := private.ops_snapshot(); v_problems jsonb := '[]'::jsonb; p jsonb; st private.ops_alert_state; v_sent integer := 0; v_keys text[] := '{}';
begin
  -- Processos automáticos com falha na última hora
  select v_problems || coalesce(jsonb_agg(jsonb_build_object('key', 'cron:' || j.jobname, 'count', n.c,
      'title', 'Processo automático com falha', 'body', j.jobname || ': ' || n.c || ' falha(s) na última hora')), '[]'::jsonb)
    into v_problems
    from cron.job j cross join lateral (select count(*)::int c from cron.job_run_details f where f.jobid = j.jobid and f.status = 'failed' and f.start_time > now() - interval '1 hour') n
   where n.c > 0;
  if (s -> 'webhook' ->> 'stuck')::int > 0 then
    v_problems := v_problems || jsonb_build_array(jsonb_build_object('key', 'webhook:stuck', 'count', (s -> 'webhook' ->> 'stuck')::int,
      'title', 'Avisos do Asaas parados', 'body', (s -> 'webhook' ->> 'stuck') || ' aviso(s) de pagamento sem processar há mais de 15 minutos'));
  end if;
  -- Aviso perdido: cobrança de produção ainda "pendente" 2 dias depois de vencer (dia sem pagamento não é falha)
  if (s -> 'webhook' ->> 'missed')::int > 0 then
    v_problems := v_problems || jsonb_build_array(jsonb_build_object('key', 'webhook:missed', 'count', (s -> 'webhook' ->> 'missed')::int,
      'title', 'Avisos do Asaas perdidos', 'body', (s -> 'webhook' ->> 'missed') || ' cobrança(s) vencida(s) há mais de 2 dias ainda constam como pendentes: confira o webhook no Asaas'));
  end if;
  for p in select x from jsonb_array_elements(s -> 'exceptions') x where (x ->> 'count')::int > 0 and x ->> 'severity' = 'bad' loop
    v_problems := v_problems || jsonb_build_array(jsonb_build_object('key', 'exc:' || (p ->> 'key'), 'count', (p ->> 'count')::int,
      'title', p ->> 'title', 'body', (p ->> 'count') || ' caso(s). Veja em Visão geral, no Huddle.'));
  end loop;

  for p in select x from jsonb_array_elements(v_problems) x loop
    v_keys := v_keys || (p ->> 'key');
    select * into st from private.ops_alert_state where key = p ->> 'key';
    if st.key is null or (p ->> 'count')::int > st.last_count or st.last_sent_at < now() - interval '12 hours' then
      insert into public.notifications (user_id, type, title, body, data)
        select pr.id, 'ops_alert', p ->> 'title', p ->> 'body', jsonb_build_object('url', 'https://apollovoleibol.github.io/management_panel_v2/')
          from public.profiles pr where pr.role = 'admin' and pr.is_active is true;
      insert into private.ops_alert_state (key, last_count, last_sent_at) values (p ->> 'key', (p ->> 'count')::int, now())
        on conflict (key) do update set last_count = excluded.last_count, last_sent_at = excluded.last_sent_at;
      v_sent := v_sent + 1;
    else
      update private.ops_alert_state set last_count = (p ->> 'count')::int where key = p ->> 'key';
    end if;
  end loop;
  -- Resolvido: some do registro, e uma volta futura alerta de novo
  delete from private.ops_alert_state where not (key = any (v_keys));
  return v_sent;
end $$;

select cron.unschedule(jobid) from cron.job where jobname = 'ops-alert';
select cron.schedule('ops-alert', '*/15 * * * *', $cron$ select private.ops_alert_tick(); $cron$);

-- ─── Permissões ───
revoke all on function private.reenroll_finish_core(uuid), private.reenroll_try_autofinish(uuid), private.reenroll_fee_from_payment(),
  private.ops_payer_doc_ok(public.athletes), private.ops_exceptions(), private.ops_snapshot(), private.ops_alert_tick() from public, anon, authenticated;
revoke all on function public.ops_health(), public.ops_event_resolve(bigint) from public, anon;
grant execute on function public.ops_health(), public.ops_event_resolve(bigint) to authenticated;

commit;
