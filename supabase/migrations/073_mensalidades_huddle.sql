-- 073 · Mensalidades v3: o Huddle no lugar do Tecnofit (página de mensalidades da administração)
--
-- 1) billing_payments ganha o TIPO da cobrança (mensalidade, pacote, avulsa, rematrícula, débito 2026, matrícula), a descrição
--    (cobranças avulsas) e quem lançou. Preenche o tipo das linhas que já existem pelos vínculos de cada uma.
-- 2) billing_settings: vencimento padrão, bonificação por pagamento em dia e os modelos das mensagens de WhatsApp (uma linha só).
--    Multa, juros e ajuste por forma continuam na política versionada (billing_policy_versions, migração 031): nada muda lá.
-- 3) billing_admin_debts(): a administração enxerga os débitos de 2026 (reenroll_debts) na grade e em Cobranças.
-- 4) Planos por equipe e ciclo: reenroll_offers (a mesma tabela da rematrícula e do contrato 2027) ganha os dias da semana em
--    número; billing_plans_list / billing_plans_save leem e gravam, e opcionalmente atualizam os planos da matrícula
--    (v2_team_payment_plans), só quando a administração marca essa opção.
-- Reaplicar não faz nada além de recriar as funções.
begin;

-- 1) Tipo da cobrança ----------------------------------------------------------------------------------------------
alter table public.billing_payments add column if not exists kind text,
  add column if not exists description text,
  add column if not exists created_by uuid references auth.users(id) on delete set null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'billing_payments_kind_check') then
    alter table public.billing_payments add constraint billing_payments_kind_check
      check (kind is null or kind in ('mensalidade','pacote','avulsa','rematricula','debito','matricula'));
  end if;
end $$;
update public.billing_payments set kind = 'mensalidade' where kind is null and subscription_id is not null;
update public.billing_payments set kind = 'pacote' where kind is null and package_id is not null;
update public.billing_payments p set kind = 'debito', athlete_id = coalesce(p.athlete_id, d.athlete_id)
  from public.reenroll_debt_payments d where p.kind is null and d.asaas_payment_id = p.asaas_payment_id;
update public.billing_payments p set kind = 'matricula', athlete_id = coalesce(p.athlete_id, e.athlete_id)
  from public.enrollments e where p.kind is null and e.asaas_payment_id = p.asaas_payment_id;
update public.billing_payments p set kind = 'rematricula', athlete_id = coalesce(p.athlete_id, r.athlete_id)
  from public.reenrollments r where p.kind is null and r.asaas_payment_id = p.asaas_payment_id;
create index if not exists billing_payments_athlete_due on public.billing_payments(env, athlete_id, due_date);

-- Data E HORA do pagamento (relatórios por horário). A cobrança do Asaas só informa a data; o instante vem do aviso de pago
-- do webhook. Os avisos já recebidos estão guardados em billing_events: recupera daí o horário dos pagamentos antigos
-- (dateCreated do aviso, no horário de Brasília; sem ele, a chegada do aviso). Pagos sem aviso ficam sem hora (só a data).
alter table public.billing_payments add column if not exists paid_at_ts timestamptz;
update public.billing_payments p set paid_at_ts = e.ts
  from (select ev.payload->'payment'->>'id' as pid,
               min(case when ev.payload->>'dateCreated' ~ '^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$'
                        then ((ev.payload->>'dateCreated')::timestamp at time zone 'America/Sao_Paulo') else ev.received_at end) as ts
          from public.billing_events ev
         where ev.event in ('PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED_IN_CASH')
         group by 1) e
 where p.paid_at_ts is null and e.pid = p.asaas_payment_id and p.status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH');

-- Registro de auditoria: novas ações (Pix gerado pela administração, cobrança avulsa e seu cancelamento, configurações, planos)
do $$ declare v_name text; begin
  select conname into v_name from pg_constraint where conrelid = 'public.billing_audit_log'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%action%';
  if v_name is not null then execute format('alter table public.billing_audit_log drop constraint %I', v_name); end if;
  alter table public.billing_audit_log add constraint billing_audit_log_action_check check (action in
    ('create','cancel','sync','create_blocked','withdraw_refused','pix','charge','charge_cancel','settings','plans'));
end $$;

-- 2) Configurações das cobranças ------------------------------------------------------------------------------------
create table if not exists public.billing_settings (
  singleton boolean primary key default true check (singleton),
  settings jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.billing_settings enable row level security;
revoke all on public.billing_settings from anon, authenticated;

create or replace function public.billing_settings_get() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.v2_can('billing','view') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return (select settings from public.billing_settings where singleton);
end $$;

create or replace function public.billing_settings_save(p_settings jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_due int; v_bonus jsonb; v_type text; v_value numeric; v_days int; v_clean jsonb;
begin
  if not private.v2_can('billing','edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if jsonb_typeof(p_settings) is distinct from 'object' then raise exception 'Configurações inválidas.' using errcode = '22023'; end if;
  v_due := (p_settings->>'due_day')::int;
  if v_due is null or v_due not between 1 and 28 then raise exception 'O vencimento padrão deve ser um dia entre 1 e 28.' using errcode = '22023'; end if;
  v_bonus := coalesce(p_settings->'bonus', '{}'::jsonb);
  v_type := coalesce(v_bonus->>'type', 'PERCENTAGE');
  v_value := coalesce((v_bonus->>'value')::numeric, 0);
  v_days := coalesce((v_bonus->>'days_before')::int, 0);
  if v_type not in ('PERCENTAGE','FIXED') then raise exception 'Tipo de bonificação inválido.' using errcode = '22023'; end if;
  if coalesce((v_bonus->>'enabled')::boolean, false) then
    if v_type = 'PERCENTAGE' and (v_value <= 0 or v_value > 50) then raise exception 'A bonificação percentual deve ficar entre 0,01%% e 50%%.' using errcode = '22023'; end if;
    if v_type = 'FIXED' and (v_value < 1 or v_value > 100000 or v_value <> trunc(v_value)) then raise exception 'A bonificação em reais deve ficar entre R$ 0,01 e R$ 1.000,00.' using errcode = '22023'; end if;
    if v_days < 0 or v_days >= v_due then raise exception 'A bonificação não pode terminar antes do dia 1.' using errcode = '22023'; end if;
  end if;
  if position('{pix}' in coalesce(p_settings->>'wa_overdue', '')) = 0 then raise exception 'A mensagem de inadimplente precisa da variável {pix}.' using errcode = '22023'; end if;
  if length(p_settings->>'wa_overdue') > 1200 or length(coalesce(p_settings->>'wa_reminder', '')) > 1200 or length(coalesce(p_settings->>'wa_overdue_link', '')) > 1200 then raise exception 'Mensagem longa demais (máximo de 1.200 caracteres).' using errcode = '22023'; end if;
  v_clean := jsonb_build_object('due_day', v_due,
    'bonus', jsonb_build_object('enabled', coalesce((v_bonus->>'enabled')::boolean, false), 'type', v_type, 'value', v_value, 'days_before', v_days),
    'wa_overdue', p_settings->>'wa_overdue', 'wa_overdue_link', coalesce(p_settings->>'wa_overdue_link', ''), 'wa_reminder', coalesce(p_settings->>'wa_reminder', ''));
  insert into public.billing_settings(singleton, settings, updated_at, updated_by) values (true, v_clean, now(), auth.uid())
    on conflict (singleton) do update set settings = excluded.settings, updated_at = now(), updated_by = auth.uid();
  insert into public.billing_audit_log(env, actor, action, detail) values ('production', auth.uid(), 'settings', v_clean);
  return v_clean;
end $$;

-- 3) Débitos de 2026 para a administração ------------------------------------------------------------------------
create or replace function public.billing_admin_debts() returns setof public.reenroll_debts language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.v2_can('billing','view') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return query select * from public.reenroll_debts order by athlete_id, ref_month;
end $$;

-- 4) Planos por equipe e ciclo -------------------------------------------------------------------------------------
alter table public.reenroll_offers add column if not exists weekdays smallint[];
update public.reenroll_offers set weekdays = array_remove(array[
    case when days ~* 'dom' then 0 end, case when days ~* 'seg' then 1 end, case when days ~* 'ter' then 2 end, case when days ~* 'qua' then 3 end,
    case when days ~* 'qui' then 4 end, case when days ~* 'sex' then 5 end, case when days ~* 's[áa]b' then 6 end]::smallint[], null)
  where weekdays is null;

create or replace function public.billing_plans_list(p_season int) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.v2_can('billing','view') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', o.key, 'team_id', o.team_id, 'label', o.label, 'location', o.location, 'days', o.days,
      'weekdays', o.weekdays, 'time_label', o.time_label, 'freq', o.freq, 'fee_cents', o.fee_cents, 'note', o.note, 'is_active', o.is_active,
      'athletes', (select count(*) from public.reenrollments r where r.offer_key = o.key and r.status = 'concluida'),
      'locked', exists (select 1 from public.reenrollments r where r.offer_key = o.key), 'reenroll_season', o.season = private.reenroll_season()) order by o.sort, o.key)
    from public.reenroll_offers o where o.season = p_season), '[]'::jsonb);
end $$;

-- p_plans: [{ key|null, freq, days, weekdays, time_label, fee_cents, is_active }]. Opções da equipe que não vierem na lista
-- ficam como estão (nunca apaga: rematrículas apontam para a chave). p_sync_enrollment = true também reescreve os planos da
-- matrícula de novos atletas (v2_team_payment_plans) com as opções ativas.
create or replace function public.billing_plans_save(p_season int, p_team uuid, p_plans jsonb, p_sync_enrollment boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.teams; p jsonb; v_key text; v_freq int; v_days smallint[]; v_fee int; v_slug text; v_n int := 0; v_sort int;
begin
  if not private.v2_can('billing','edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select * into t from public.teams where id = p_team;
  if t.id is null then raise exception 'Equipe não encontrada.' using errcode = '22023'; end if;
  if p_season not between 2026 and 2100 then raise exception 'Ciclo inválido.' using errcode = '22023'; end if;
  if jsonb_typeof(p_plans) is distinct from 'array' or jsonb_array_length(p_plans) > 12 then raise exception 'Lista de planos inválida.' using errcode = '22023'; end if;
  v_slug := trim(both '-' from regexp_replace(lower(translate(t.name, 'áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ', 'aaaaeeiooouucAAAAEEIOOOUUC')), '[^a-z0-9]+', '-', 'g'));
  select coalesce(max(sort), 0) into v_sort from public.reenroll_offers where season = p_season;
  for p in select * from jsonb_array_elements(p_plans) loop
    v_freq := (p->>'freq')::int; v_fee := (p->>'fee_cents')::int;
    v_days := array(select distinct x::smallint from jsonb_array_elements_text(coalesce(p->'weekdays', '[]'::jsonb)) x order by 1);
    if v_freq is null or v_freq not between 1 and 7 then raise exception 'Frequência inválida.' using errcode = '22023'; end if;
    if cardinality(v_days) <> v_freq or exists (select 1 from unnest(v_days) d where d not between 0 and 6) then
      raise exception 'O plano de %x por semana precisa de exatamente % dia(s) da semana.', v_freq, v_freq using errcode = '22023'; end if;
    if v_fee is null or v_fee < 500 or v_fee > 9999999 then raise exception 'Mensalidade inválida no plano de %x por semana.', v_freq using errcode = '22023'; end if;
    v_key := nullif(p->>'key', '');
    -- Proteção da rematrícula: a oferta já escolhida por alguma família (contrato assinado sobre ela) não muda de preço,
    -- dias nem frequência; e o ciclo da rematrícula não ganha oferta nova (o Anexo I do contrato casa pela chave com TURMAS_2027).
    if v_key is not null and exists (select 1 from public.reenrollments r where r.offer_key = v_key)
       and exists (select 1 from public.reenroll_offers o where o.key = v_key and (o.fee_cents <> v_fee or split_part(o.freq, 'x', 1)::int <> v_freq
         or coalesce(o.weekdays, '{}') <> v_days)) then
      raise exception 'O plano % já foi escolhido na rematrícula: preço, dias e frequência não podem mudar.', v_key using errcode = '22023'; end if;
    if v_key is null and p_season = private.reenroll_season() then
      raise exception 'O ciclo % está em rematrícula: novas opções entram depois do fim da rematrícula.', p_season using errcode = '22023'; end if;
    if v_key is not null then
      update public.reenroll_offers set freq = v_freq || 'x por semana', days = coalesce(nullif(p->>'days', ''), days), weekdays = v_days,
        time_label = coalesce(nullif(trim(p->>'time_label'), ''), time_label), fee_cents = v_fee, is_active = coalesce((p->>'is_active')::boolean, true)
       where key = v_key and season = p_season and team_id = p_team;
      if not found then raise exception 'Plano % não pertence a esta equipe neste ciclo.', v_key using errcode = '22023'; end if;
    else
      v_key := v_slug || '-' || v_freq || 'x-' || p_season;
      while exists (select 1 from public.reenroll_offers where key = v_key) loop v_n := v_n + 1; v_key := v_slug || '-' || v_freq || 'x-' || p_season || '-' || v_n; end loop;
      v_sort := v_sort + 1;
      insert into public.reenroll_offers(key, season, team_id, label, location, days, weekdays, time_label, freq, fee_cents, sort, is_active)
      values (v_key, p_season, p_team, t.name, coalesce((select o.location from public.reenroll_offers o where o.team_id = p_team order by o.season desc limit 1), ''),
        coalesce(nullif(p->>'days', ''), ''), v_days, coalesce(nullif(trim(p->>'time_label'), ''), 'A definir'), v_freq || 'x por semana', v_fee, v_sort, coalesce((p->>'is_active')::boolean, true));
    end if;
  end loop;
  if p_sync_enrollment then
    insert into public.v2_team_payment_plans(team_id, available_payment_plans, updated_at)
    select p_team, coalesce(array_agg(format('%sx por semana - R$ %s - sem taxa de matrícula', split_part(o.freq, 'x', 1),
        -- "1,234.50" (lc_numeric C) → "1.234,50", o formato que enroll, Huddle e chatbot leem
        translate(to_char(o.fee_cents / 100.0, 'FM999,990.00'), ',.', '.,')) order by o.freq), '{}'), now()
      from public.reenroll_offers o where o.season = p_season and o.team_id = p_team and o.is_active
    on conflict (team_id) do update set available_payment_plans = excluded.available_payment_plans, updated_at = now();
  end if;
  insert into public.billing_audit_log(env, actor, action, detail) values ('production', auth.uid(), 'plans', jsonb_build_object('season', p_season, 'team', p_team, 'plans', p_plans, 'sync', p_sync_enrollment));
  return (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(public.billing_plans_list(p_season)) x where x->>'team_id' = p_team::text);
end $$;

revoke all on function public.billing_settings_get(), public.billing_settings_save(jsonb), public.billing_admin_debts(),
  public.billing_plans_list(int), public.billing_plans_save(int, uuid, jsonb, boolean) from public, anon;
grant execute on function public.billing_settings_get(), public.billing_settings_save(jsonb), public.billing_admin_debts(),
  public.billing_plans_list(int), public.billing_plans_save(int, uuid, jsonb, boolean) to authenticated;

commit;
