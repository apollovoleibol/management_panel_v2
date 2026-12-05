-- 073 · Mensalidades v3: o Huddle no lugar do Tecnofit (página de mensalidades da administração)
--
-- 1) billing_payments ganha o TIPO da cobrança (mensalidade, pacote, avulsa, rematrícula, débito 2026, matrícula), a descrição
--    (cobranças avulsas) e quem lançou. Preenche o tipo das linhas que já existem pelos vínculos de cada uma.
-- 2) billing_settings: vencimento padrão e os modelos das mensagens de WhatsApp (uma linha só).
--    Multa, juros e ajuste por forma continuam na política versionada (billing_policy_versions, migração 031).
-- 5) Desconto de pontualidade do contrato 2027 (cláusulas 4.2 e 5.1): o valor do plano já é o valor com desconto; pago em
--    atraso, vale o integral (plano + 5%) e multa e juros incidem sobre ele. Entra na política versionada como "punctuality":
--    nova versão publicada aqui; mensalidades de 2027 ainda em aberto recebem o campo no snapshot (as de 2026 não mudam).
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

-- Registro de auditoria: novas ações (Pix gerado pela administração, cobrança avulsa e seu cancelamento, configurações, planos,
-- diferença a cobrar, mensalidade da rematrícula). Mantém TODAS as ações das migrações anteriores (056, 057 e 058: pacotes e matrícula).
do $$ declare v_name text; begin
  select conname into v_name from pg_constraint where conrelid = 'public.billing_audit_log'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%action%';
  if v_name is not null then execute format('alter table public.billing_audit_log drop constraint %I', v_name); end if;
  alter table public.billing_audit_log add constraint billing_audit_log_action_check check (action in
    ('create','cancel','sync','create_blocked','withdraw_refused','package_purchase','package_activate','package_exit_request','package_exit_approve',
     'package_exit_reject','package_blocked','enroll','enroll_subscription_failed','enroll_subscription_deferred',
     'pix','charge','charge_cancel','settings','plans','shortfall','reenroll_billing'));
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
declare v_due int; v_clean jsonb;
begin
  if not private.v2_can('billing','edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if jsonb_typeof(p_settings) is distinct from 'object' then raise exception 'Configurações inválidas.' using errcode = '22023'; end if;
  v_due := (p_settings->>'due_day')::int;
  if v_due is null or v_due not between 1 and 28 then raise exception 'O vencimento padrão deve ser um dia entre 1 e 28.' using errcode = '22023'; end if;
  if position('{pix}' in coalesce(p_settings->>'wa_overdue', '')) = 0 then raise exception 'A mensagem de inadimplente precisa da variável {pix}.' using errcode = '22023'; end if;
  if length(p_settings->>'wa_overdue') > 1200 or length(coalesce(p_settings->>'wa_reminder', '')) > 1200 or length(coalesce(p_settings->>'wa_overdue_link', '')) > 1200 or length(coalesce(p_settings->>'wa_reminder_pix', '')) > 1200 then raise exception 'Mensagem longa demais (máximo de 1.200 caracteres).' using errcode = '22023'; end if;
  v_clean := jsonb_build_object('due_day', v_due,
    'wa_overdue', p_settings->>'wa_overdue', 'wa_overdue_link', coalesce(p_settings->>'wa_overdue_link', ''), 'wa_reminder', coalesce(p_settings->>'wa_reminder', ''),
    'wa_reminder_pix', coalesce(p_settings->>'wa_reminder_pix', ''),
    -- Gera sozinha a mensalidade (Pix a partir de fevereiro) e o janeiro com a taxa abatida de cada rematrícula confirmada (075)
    'auto_reenroll_billing', coalesce((p_settings->>'auto_reenroll_billing')::boolean, false));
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
      'locked', exists (select 1 from public.reenrollments r where r.offer_key = o.key), 'reenroll_season', o.season = private.reenroll_season(), 'enroll_season', o.season = private.billing_enroll_season()) order by o.sort, o.key)
    from public.reenroll_offers o where o.season = p_season), '[]'::jsonb);
end $$;

-- p_plans: [{ key|null, freq, days, weekdays, time_label, fee_cents, is_active }]. Opções da equipe que não vierem na lista
-- ficam como estão (nunca apaga: rematrículas apontam para a chave). p_sync_enrollment = true também reescreve os planos da
-- matrícula de novos atletas (v2_team_payment_plans) com as opções ativas.
-- Ciclo cujos preços valem para quem se matricula agora: o da próxima mensalidade recorrente. Em dezembro (a recorrência começa
-- em janeiro) ou no recesso depois do fim dos treinos do ano (seasons.trainings_until), é o ciclo seguinte; senão, o do ano.
create or replace function private.billing_enroll_season() returns int language sql stable set search_path = '' as $$
  select case when extract(month from d) = 12 or exists (select 1 from public.seasons s where s.year = y and s.trainings_until < d) then y + 1 else y end
    from (select (now() at time zone 'America/Sao_Paulo')::date as d, extract(year from now() at time zone 'America/Sao_Paulo')::int as y) t $$;

-- teams.available_payment_plans (lido pelo Manager App, chatbot, cadastro de atletas e, pelo gatilho da migração 018, pela função enroll)
-- a partir das ofertas ativas do ciclo. Rótulo de plano com a mesma frequência e o mesmo preço é mantido (atletas ficam ligados a ele);
-- rótulos fora do formato "Nx por semana - R$ ..." são preservados. Equipe sem nenhuma oferta no ciclo não é alterada.
create or replace function private.billing_sync_team_plans(p_team uuid, p_season int) returns int language plpgsql security definer set search_path = '' as $$
declare v_old text[]; v_new text[] := '{}'; o record; v_label text; v_keep text; v_price text; v_moved int := 0; v_n int;
begin
  if not exists (select 1 from public.reenroll_offers where team_id = p_team and season = p_season) then return 0; end if;
  select coalesce(available_payment_plans, '{}') into v_old from public.teams where id = p_team;
  for o in select distinct on (split_part(freq, 'x', 1)::int) split_part(freq, 'x', 1)::int as days, fee_cents
             from public.reenroll_offers where team_id = p_team and season = p_season and is_active order by split_part(freq, 'x', 1)::int, sort, key loop
    -- "1,234.50" (lc_numeric C) → "1.234,50", o formato que enroll, Huddle, Manager App e chatbot leem
    v_price := translate(to_char(o.fee_cents / 100.0, 'FM999,990.00'), ',.', '.,');
    select l into v_keep from unnest(v_old) l
     where (regexp_match(l, '^\s*(\d)\s*x\s*por\s*semana\s*[-–—]\s*R\$\s*([\d.]+,\d{2})', 'i')) is not null
       and (regexp_match(l, '^\s*(\d)\s*x', 'i'))[1]::int = o.days
       and replace(replace((regexp_match(l, 'R\$\s*([\d.]+,\d{2})'))[1], '.', ''), ',', '')::int = o.fee_cents limit 1;
    v_label := coalesce(v_keep, format('%sx por semana - R$ %s - sem taxa de matrícula', o.days, v_price));
    v_new := v_new || v_label;
    -- O plano do atleta dá o valor da mensalidade recorrente (billing-asaas → create confere o valor com este rótulo).
    -- 1) Quem concluiu a rematrícula do ciclo escolheu equipe e frequência (reenrollments.offer_key): vale a escolha,
    --    mesmo quando ela troca de equipe ou de frequência.
    update public.v2_athlete_payment_settings s set payment_plan = v_label, updated_at = now()
      from public.reenrollments r join public.reenroll_offers ro on ro.key = r.offer_key
     where r.athlete_id = s.athlete_id and r.season = p_season and r.status = 'concluida'
       and ro.team_id = p_team and ro.season = p_season and split_part(ro.freq, 'x', 1)::int = o.days
       and s.payment_plan is distinct from v_label;
    get diagnostics v_n = row_count; v_moved := v_moved + v_n;
    -- 2) Sem essa escolha: atletas da equipe com plano da mesma frequência passam ao rótulo novo; outro plano não é tocado.
    update public.v2_athlete_payment_settings s set payment_plan = v_label, updated_at = now()
      from public.athletes a
     where a.id = s.athlete_id and a.team_id = p_team and s.payment_plan is distinct from v_label
       and (regexp_match(s.payment_plan, '^\s*(\d)\s*x\s*por\s*semana', 'i'))[1]::int = o.days
       and not exists (select 1 from public.reenrollments r where r.athlete_id = s.athlete_id and r.season = p_season
                          and r.status = 'concluida' and r.offer_key is not null);
    get diagnostics v_n = row_count; v_moved := v_moved + v_n;
  end loop;
  v_new := v_new || array(select l from unnest(v_old) l where (regexp_match(l, '^\s*\d\s*x\s*por\s*semana\s*[-–—]\s*R\$', 'i')) is null and trim(l) <> '');
  update public.teams set available_payment_plans = v_new where id = p_team and available_payment_plans is distinct from v_new;
  return v_moved;
end $$;
revoke all on function private.billing_enroll_season(), private.billing_sync_team_plans(uuid, int) from public, anon, authenticated;

-- Sincroniza todas as equipes com os planos do ciclo da matrícula (usar na virada do ano, em 1º de dezembro, ou para conferir).
create or replace function public.billing_plans_sync() returns jsonb language plpgsql security definer set search_path = '' as $$
declare t record; v_moved int := 0; v_season int := private.billing_enroll_season(); v_teams int := 0;
begin
  if not private.v2_can('billing','edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  for t in select distinct team_id from public.reenroll_offers where season = v_season loop
    v_moved := v_moved + private.billing_sync_team_plans(t.team_id, v_season); v_teams := v_teams + 1;
  end loop;
  insert into public.billing_audit_log(env, actor, action, detail) values ('production', auth.uid(), 'plans', jsonb_build_object('sync_all', v_season, 'teams', v_teams, 'athletes', v_moved));
  return jsonb_build_object('season', v_season, 'teams', v_teams, 'athletes', v_moved);
end $$;
revoke all on function public.billing_plans_sync() from public, anon;
grant execute on function public.billing_plans_sync() to authenticated;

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
    -- dias nem frequência. Opção nova no ciclo da rematrícula é permitida: o Huddle a cria desativada, e a administração liga
    -- quando quiser que ela apareça para as famílias (o Anexo I do contrato é uma lista fixa; o quadro-resumo mostra a turma escolhida).
    if v_key is not null and exists (select 1 from public.reenrollments r where r.offer_key = v_key)
       and exists (select 1 from public.reenroll_offers o where o.key = v_key and (o.fee_cents <> v_fee or split_part(o.freq, 'x', 1)::int <> v_freq
         or coalesce(o.weekdays, '{}') <> v_days)) then
      raise exception 'O plano % já foi escolhido na rematrícula: preço, dias e frequência não podem mudar.', v_key using errcode = '22023'; end if;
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
  -- Planos do ciclo da matrícula = os planos da equipe em todo o ecossistema (Manager App, chatbot, matrícula, cadastro de atletas):
  -- sempre sincroniza (p_sync_enrollment ficou só por compatibilidade da assinatura).
  if p_season = private.billing_enroll_season() then
    -- A matrícula escolhe pelo número de treinos: duas opções ativas com a mesma frequência na equipe deixariam o preço ambíguo
    if exists (select 1 from public.reenroll_offers where team_id = p_team and season = p_season and is_active group by split_part(freq, 'x', 1) having count(*) > 1) then
      raise exception 'Há duas opções ativas com a mesma frequência nesta equipe. A matrícula escolhe pelo número de treinos: desative uma delas.' using errcode = '22023'; end if;
    perform private.billing_sync_team_plans(p_team, p_season);
  end if;
  insert into public.billing_audit_log(env, actor, action, detail) values ('production', auth.uid(), 'plans', jsonb_build_object('season', p_season, 'team', p_team, 'plans', p_plans, 'sync', p_season = private.billing_enroll_season()));
  return (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(public.billing_plans_list(p_season)) x where x->>'team_id' = p_team::text);
end $$;

revoke all on function public.billing_settings_get(), public.billing_settings_save(jsonb), public.billing_admin_debts(),
  public.billing_plans_list(int), public.billing_plans_save(int, uuid, jsonb, boolean) from public, anon;
grant execute on function public.billing_settings_get(), public.billing_settings_save(jsonb), public.billing_admin_debts(),
  public.billing_plans_list(int), public.billing_plans_save(int, uuid, jsonb, boolean) to authenticated;


-- 5) Desconto de pontualidade (contrato 2027) ----------------------------------------------------------------------
create or replace function private.billing_validate_policy(p jsonb) returns void language plpgsql immutable set search_path='' as $$
declare v numeric; t jsonb; prev_day integer:=0; d integer; typ text; count_t integer:=0; monthly numeric;
begin
 if jsonb_typeof(p) is distinct from 'object' or jsonb_typeof(p->'enabled') is distinct from 'boolean'
 or jsonb_typeof(p->'methods') is distinct from 'object' or jsonb_typeof(p->'fine') is distinct from 'object'
 or jsonb_typeof(p->'tiers') is distinct from 'array' or jsonb_typeof(p->'graceDays') is distinct from 'number' then
  raise exception 'Formato da regra de cobrança inválido'; end if;
 if (select count(*) from jsonb_object_keys(p->'methods'))<>2 then raise exception 'Configure somente Pix e cartão'; end if;
 if (p->>'graceDays')::numeric <> trunc((p->>'graceDays')::numeric) or (p->>'graceDays')::numeric not between 0 and 365 then
  raise exception 'Tolerância deve estar entre 0 e 365 dias'; end if;
 foreach typ in array array['PIX','CREDIT_CARD'] loop
  if jsonb_typeof(p->'methods'->typ) is distinct from 'number' then raise exception 'Percentual da modalidade inválido'; end if;
  v:=(p->'methods'->>typ)::numeric;
  if v not between -20 and 10 or v<>round(v,4) then raise exception 'Percentual da modalidade deve estar entre -20 e 10, com até quatro casas'; end if;
 end loop;
 typ:=p->'fine'->>'type';
 if typ not in ('PERCENTAGE','FIXED') or typ is null or jsonb_typeof(p->'fine'->'value') is distinct from 'number' then raise exception 'Multa inválida'; end if;
 v:=(p->'fine'->>'value')::numeric;
 if v<0 or v>2147483647 or v<>round(v,4) or (typ='PERCENTAGE' and v>2) or (typ='FIXED' and v<>trunc(v)) then raise exception 'Multa percentual máxima de 2%%; valor fixo em centavos'; end if;
 for t in select value from jsonb_array_elements(p->'tiers') loop
  count_t:=count_t+1;
  if jsonb_typeof(t->'fromDay') is distinct from 'number' or jsonb_typeof(t->'rate') is distinct from 'number' then raise exception 'Faixa inválida'; end if;
  v:=(t->>'fromDay')::numeric;
  if v<>trunc(v) or v not between 1 and 36500 then raise exception 'Dia inicial da faixa inválido'; end if;
  d:=v::integer;
  if d<=prev_day or (count_t=1 and d<>1) then raise exception 'Faixas devem iniciar no dia 1 e ser crescentes'; end if;
  prev_day:=d; v:=(t->>'rate')::numeric;
  if v not between 0 and 100 or v<>round(v,4) or coalesce(t->>'period','') not in ('day','week','month') then raise exception 'Taxa ou período da faixa inválido'; end if;
  monthly:=case t->>'period' when 'day' then v*30 when 'week' then v*30/7 else v end;
  if monthly>1.000001 then raise exception 'Juros da faixa % acima de 1%% ao mês (equivale a % por mês)',count_t,round(monthly,2); end if;
 end loop;
 if count_t not between 1 and 20 then raise exception 'Configure de uma a vinte faixas'; end if;
 -- Desconto de pontualidade (contrato 2027, cláusula 4.2): opcional; de 0 a 20%, com até quatro casas.
 if p ? 'punctuality' then
  if jsonb_typeof(p->'punctuality') is distinct from 'number' then raise exception 'Desconto de pontualidade inválido'; end if;
  v:=(p->>'punctuality')::numeric;
  if v not between 0 and 20 or v<>round(v,4) then raise exception 'Desconto de pontualidade deve ficar entre 0 e 20%%'; end if;
 end if;
end; $$;
revoke all on function private.billing_validate_policy(jsonb) from public,anon,authenticated;

-- Nova versão da política com os encargos do contrato 2027 (cláusulas 4.2 e 5.1): desconto de pontualidade de 5%, multa única
-- de 2% e juros simples de 1% ao mês, ligados. Mantém a tolerância e os ajustes por forma de pagamento da versão em vigor.
-- Só publica se a versão em vigor ainda não for essa (reaplicar a migração não cria versões repetidas).
do $$ declare v_old jsonb; v_policy jsonb; begin
  perform pg_advisory_xact_lock(31031031);
  select policy into v_old from public.billing_policy_versions order by version desc limit 1;
  if v_old is not null then
    v_policy := v_old || jsonb_build_object('enabled', true, 'punctuality', 5,
      'fine', jsonb_build_object('type', 'PERCENTAGE', 'value', 2),
      'tiers', jsonb_build_array(jsonb_build_object('fromDay', 1, 'rate', 1, 'period', 'month')));
    if v_policy is distinct from v_old then
      perform private.billing_validate_policy(v_policy);
      insert into public.billing_policy_versions(policy) values (v_policy);
    end if;
  end if;
end $$;

-- Mensalidades de 2027 já geradas e ainda em aberto: o snapshot passa a ter as regras do contrato 2027 (pontualidade, multa e
-- juros), que valem para toda a temporada. Cobranças de 2026, pagas ou canceladas não mudam.
update public.billing_payments
   set policy_snapshot = policy_snapshot || jsonb_build_object('enabled', true, 'punctuality', 5,
     'fine', jsonb_build_object('type', 'PERCENTAGE', 'value', 2),
     'tiers', jsonb_build_array(jsonb_build_object('fromDay', 1, 'rate', 1, 'period', 'month')))
 where policy_snapshot is not null and not (policy_snapshot ? 'punctuality')
   and coalesce(kind, 'mensalidade') = 'mensalidade' and subscription_id is not null
   and due_date >= date '2027-01-01' and status in ('PENDING', 'OVERDUE');


-- Sincronização inicial: os planos do ciclo da matrícula passam a valer em todo o ecossistema (Manager App, chatbot, matrícula)
do $$ declare t record; v_total int := 0; v_season int := private.billing_enroll_season(); begin
  for t in select id from public.teams loop v_total := v_total + private.billing_sync_team_plans(t.id, v_season); end loop;
  raise notice 'Planos de % sincronizados com as equipes; % atleta(s) passaram ao rótulo do novo valor.', v_season, v_total;
end $$;

-- Portal: a previsão "se pagar daqui a N dias" (forecast_terms) passa a levar o desconto de pontualidade.
create or replace function public.billing_portal_data() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.billing_portal_base_data();
 result:=jsonb_set(result,'{subscriptions}',coalesce((select jsonb_agg(j.value || jsonb_build_object(
  'automatic_mode',s.automatic_mode,
  'not_before',s.not_before,
  'pix_authorization_available',s.automatic_mode='PIX_AUTOMATIC' and coalesce(c.enabled and c.sandbox_validated and c.eligibility='ELIGIBLE',false),
  'pix_authorization_status',a.provider_status,'pix_automatic_ready',coalesce(a.state='ACTIVE' and a.recurrence_confirmed,false),
  'automatic_status',a.state,
  'card_automatic_ready',s.method='CREDIT_CARD' and s.status='active' and s.asaas_subscription_id is not null))
  from jsonb_array_elements(result->'subscriptions') j
  join public.billing_subscriptions s on s.id=(j.value->>'id')::uuid
  left join public.billing_pix_authorizations a on a.subscription_id=s.id and a.env=s.env
  left join public.billing_pix_automatic_config c on c.env=s.env),'[]'::jsonb));
 result:=jsonb_set(result,'{payments}',coalesce((select jsonb_agg(j.value || jsonb_build_object(
  'automatic_debit_status',i.status,
  'automatic_debit_ready',coalesce(a.state='ACTIVE' and a.recurrence_confirmed and i.status='SCHEDULED',false))
  -- 073: a previsão de valores do portal também considera a perda do desconto de pontualidade
  || case when j.value->'forecast_terms' is not null and bp.policy_snapshot ? 'punctuality'
      then jsonb_build_object('forecast_terms',(j.value->'forecast_terms') || jsonb_build_object('punctuality',bp.policy_snapshot->'punctuality'))
      else '{}'::jsonb end)
  from jsonb_array_elements(result->'payments') j
  left join public.billing_payments bp on bp.id=(j.value->>'id')::uuid
  left join lateral(select x.* from public.billing_pix_payment_instructions x
   where x.env=j.value->>'env' and x.asaas_payment_id=j.value->>'asaas_payment_id' order by x.updated_at desc limit 1) i on true
  left join public.billing_pix_authorizations a on a.id=i.authorization_id and a.subscription_id=(j.value->>'subscription_id')::uuid and a.env=j.value->>'env'),'[]'::jsonb));
 return result;
end; $$;
revoke all on function public.billing_portal_data() from public,anon;
grant execute on function public.billing_portal_data() to authenticated;


-- 6) Diferença a cobrar (contrato 2027, cláusula 4.3) ---------------------------------------------------------------
-- Mensalidade paga depois do vencimento por menos que o devido (Pix gerado antes do vencimento, sem o integral + 5%, a multa e
-- os juros). O webhook grava a diferença; a administração cobra à parte (cobrança avulsa ligada aqui) ou dispensa, com motivo.
alter table public.billing_payments
  add column if not exists shortfall_cents integer check (shortfall_cents is null or shortfall_cents > 0),
  add column if not exists shortfall_expected_cents integer,
  add column if not exists shortfall_payment_id uuid references public.billing_payments(id) on delete set null,
  add column if not exists shortfall_resolved_at timestamptz,
  add column if not exists shortfall_resolved_by uuid references auth.users(id) on delete set null,
  add column if not exists shortfall_note text;

create or replace function public.billing_shortfall_waive(p_payment uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare v_row public.billing_payments;
begin
  if not private.v2_can('billing','edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Informe o motivo da dispensa.' using errcode = '22023'; end if;
  select * into v_row from public.billing_payments where id = p_payment for update;
  if v_row.id is null or v_row.shortfall_cents is null then raise exception 'Esta cobrança não tem diferença a cobrar.' using errcode = '22023'; end if;
  if v_row.shortfall_resolved_at is not null then raise exception 'A diferença já foi resolvida.' using errcode = '22023'; end if;
  update public.billing_payments set shortfall_resolved_at = now(), shortfall_resolved_by = auth.uid(),
    shortfall_note = 'Dispensada: ' || left(trim(p_reason), 300) where id = p_payment;
  insert into public.billing_audit_log(env, actor, action, athlete_id, value_cents, detail)
    values (v_row.env, auth.uid(), 'shortfall', v_row.athlete_id, v_row.shortfall_cents, jsonb_build_object('payment', p_payment, 'waived', true, 'reason', left(trim(p_reason), 300)));
end $$;
revoke all on function public.billing_shortfall_waive(uuid, text) from public, anon;
grant execute on function public.billing_shortfall_waive(uuid, text) to authenticated;

commit;
