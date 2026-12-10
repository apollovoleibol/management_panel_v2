-- 105 · Conciliação diária com o Asaas
-- Todo dia a função asaas-reconcile copia do Asaas o extrato completo (entradas, taxas, estornos, transferências, saques),
-- todas as cobranças (qualquer origem e situação), o saldo e o estado dos webhooks. Depois private.asaas_recon_apply
-- compara com o que o Huddle sabe e registra o que não se explica. Divergências entram na Saúde do sistema: aparecem no
-- sino do Huddle e, se forem graves, viram alerta no celular da administração (ops_alert_tick, migração 076).
-- Nada aqui escreve no Asaas: a conciliação só lê.
begin;

-- ─── Cópia do Asaas ───
create table if not exists public.asaas_ledger (            -- extrato (GET /financialTransactions)
  id text primary key,
  env text not null,
  date date not null,
  type text not null,
  value_cents bigint not null,                               -- com sinal: saída é negativa
  balance_cents bigint,
  description text,
  payment_id text,
  transfer_id text,
  raw jsonb not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists asaas_ledger_env_date on public.asaas_ledger (env, date desc);
create index if not exists asaas_ledger_payment on public.asaas_ledger (payment_id);

create table if not exists public.asaas_charges (           -- cobranças (GET /payments)
  id text primary key,
  env text not null,
  status text not null,
  billing_type text,
  value_cents bigint not null,
  net_cents bigint,
  due_date date,
  date_created date,
  payment_date date,
  customer text,
  customer_name text,
  subscription text,
  external_reference text,
  description text,
  raw jsonb not null,
  last_seen_at timestamptz not null default now()
);
create index if not exists asaas_charges_env_created on public.asaas_charges (env, date_created desc);

create table if not exists public.asaas_recon_runs (
  id bigint generated always as identity primary key,
  env text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  error text,
  trigger text not null default 'cron',                     -- cron | manual
  balance_cents bigint,                                      -- saldo informado pelo Asaas
  ledger_balance_cents bigint,                               -- saldo do último movimento do extrato
  webhooks jsonb,
  stats jsonb
);
create index if not exists asaas_recon_runs_env on public.asaas_recon_runs (env, started_at desc);

-- O que não se explica. "bad" = divergência (some sozinha quando corrigida); "review" = movimento a conferir uma vez.
create table if not exists public.asaas_recon_findings (
  key text primary key,
  env text not null,
  kind text not null,
  severity text not null check (severity in ('bad', 'review')),
  ref text,
  title text not null,
  body text,
  value_cents bigint,
  occurred_on date,
  data jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz,                                   -- a condição deixou de existir
  reviewed_at timestamptz,                                   -- alguém conferiu e explicou
  reviewed_by uuid,
  review_note text
);
create index if not exists asaas_recon_findings_open on public.asaas_recon_findings (env, severity) where resolved_at is null and reviewed_at is null;

alter table public.asaas_ledger enable row level security;
alter table public.asaas_charges enable row level security;
alter table public.asaas_recon_runs enable row level security;
alter table public.asaas_recon_findings enable row level security;
revoke all on public.asaas_ledger, public.asaas_charges, public.asaas_recon_runs, public.asaas_recon_findings from anon, authenticated;

-- ─── Regras da conciliação ───
-- A produção começou em 04/12/2026: antes disso só há sandbox.
create or replace function private.brl(p_cents bigint) returns text language sql immutable set search_path = '' as $$
  select case when p_cents < 0 then '-' else '' end || 'R$ ' || translate(to_char(abs(p_cents) / 100.0, 'FM999G999G990D00'), ',.', '.,') $$;
create or replace function private.asaas_status_pt(p text) returns text language sql immutable set search_path = '' as $$
  select case p when 'PENDING' then 'aguardando pagamento' when 'OVERDUE' then 'vencida' when 'RECEIVED' then 'paga'
    when 'CONFIRMED' then 'paga (cartão)' when 'RECEIVED_IN_CASH' then 'paga em dinheiro' when 'REFUNDED' then 'estornada'
    when 'REFUND_REQUESTED' then 'estorno pedido' when 'CHARGEBACK_REQUESTED' then 'contestada' when 'DELETED' then 'apagada'
    when 'AWAITING_RISK_ANALYSIS' then 'em análise' else lower(coalesce(p, '?')) end $$;
create or replace function private.asaas_method_pt(p text) returns text language sql immutable set search_path = '' as $$
  select case p when 'PIX' then 'Pix' when 'CREDIT_CARD' then 'cartão' when 'BOLETO' then 'boleto' else coalesce(lower(p), '') end $$;
create or replace function private.asaas_recon_since() returns date language sql immutable as $$ select date '2026-12-01' $$;

create or replace function private.asaas_recon_apply(p_env text, p_run bigint) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_run public.asaas_recon_runs; v_now timestamptz := now(); v_open int; v_new int;
begin
  select * into v_run from public.asaas_recon_runs where id = p_run;
  create temp table if not exists pg_temp._recon (key text primary key, kind text, severity text, ref text, title text, body text,
    value_cents bigint, occurred_on date, data jsonb) on commit drop;
  truncate pg_temp._recon;

  -- 1. Cobrança no Asaas que o Huddle não conhece (criada no painel do Asaas, ou aviso perdido)
  insert into pg_temp._recon
  select 'charge_unknown:' || c.id, 'charge_unknown', 'bad', c.id, 'Cobrança que o Huddle não conhece',
         coalesce(c.customer_name, 'Cliente ' || coalesce(c.customer, '?')) || ' · ' || coalesce(c.description, 'sem descrição') || ' · ' || private.asaas_method_pt(c.billing_type)
           || ', ' || private.asaas_status_pt(c.status) || ' · criada em ' || to_char(c.date_created, 'DD/MM/YYYY'),
         c.value_cents, c.date_created, jsonb_build_object('status', c.status, 'billing_type', c.billing_type, 'invoice_url', c.raw ->> 'invoiceUrl')
    from public.asaas_charges c
   where c.env = p_env and c.status <> 'DELETED'
     and not exists (select 1 from public.billing_payments bp where bp.asaas_payment_id = c.id);

  -- 2. Cobrança que o Huddle tem e o Asaas não lista mais (apagada lá sem aviso)
  insert into pg_temp._recon
  select 'charge_missing:' || bp.asaas_payment_id, 'charge_missing', 'bad', bp.asaas_payment_id, 'Cobrança apagada no Asaas',
         coalesce(a.full_name, 'Sem atleta') || ' · o Huddle ainda mostra "' || private.asaas_status_pt(bp.status) || '"',
         bp.value_cents, bp.due_date, jsonb_build_object('athlete_id', bp.athlete_id, 'huddle_status', bp.status)
    from public.billing_payments bp left join public.athletes a on a.id = bp.athlete_id
   where bp.env = p_env and coalesce(bp.status, '') <> 'DELETED' and bp.asaas_payment_id is not null
     and not exists (select 1 from public.asaas_charges c where c.id = bp.asaas_payment_id and c.status <> 'DELETED')
     and coalesce(bp.updated_at, v_now) < v_run.started_at - interval '30 minutes';

  -- 3. Situação ou valor diferente entre o Asaas e o Huddle
  insert into pg_temp._recon
  select 'status_diff:' || c.id, 'status_diff', 'bad', c.id, 'Situação diferente no Asaas',
         coalesce(a.full_name, 'Sem atleta') || ' · Asaas: ' || private.asaas_status_pt(c.status) || ' · Huddle: ' || private.asaas_status_pt(bp.status),
         c.value_cents, coalesce(c.payment_date, c.due_date), jsonb_build_object('athlete_id', bp.athlete_id, 'asaas', c.status, 'huddle', bp.status)
    from public.asaas_charges c join public.billing_payments bp on bp.asaas_payment_id = c.id
    left join public.athletes a on a.id = bp.athlete_id
   where c.env = p_env and c.status <> coalesce(bp.status, '')
     and not (c.status in ('RECEIVED', 'CONFIRMED') and bp.status in ('RECEIVED', 'CONFIRMED'))
     and coalesce(bp.updated_at, v_now) < v_run.started_at - interval '30 minutes';
  insert into pg_temp._recon
  select 'value_diff:' || c.id, 'value_diff', 'bad', c.id, 'Valor diferente no Asaas',
         coalesce(a.full_name, 'Sem atleta') || ' · Asaas: ' || private.brl(c.value_cents) || ' · Huddle: ' || private.brl(bp.value_cents),
         c.value_cents, c.due_date, jsonb_build_object('athlete_id', bp.athlete_id, 'huddle_cents', bp.value_cents)
    from public.asaas_charges c join public.billing_payments bp on bp.asaas_payment_id = c.id
    left join public.athletes a on a.id = bp.athlete_id
   where c.env = p_env and c.status <> 'DELETED' and c.value_cents <> bp.value_cents
     and coalesce(bp.updated_at, v_now) < v_run.started_at - interval '30 minutes';

  -- 4. Mensalidade em dobro: duas cobranças válidas do mesmo atleta para o mesmo mês
  insert into pg_temp._recon
  select 'duplicate:' || d.athlete_id || ':' || d.reference_month, 'duplicate', 'bad', d.ids[1], 'Mensalidade em dobro',
         coalesce(a.full_name, 'Atleta') || ' · ' || d.n || ' cobranças para ' || d.reference_month,
         d.total, null::date, jsonb_build_object('athlete_id', d.athlete_id, 'payments', to_jsonb(d.ids))
    from (select bp.athlete_id, bp.reference_month, count(*) n, sum(bp.value_cents) total, array_agg(bp.asaas_payment_id order by bp.due_date) ids
            from public.billing_payments bp
           where bp.env = p_env and bp.kind = 'mensalidade' and bp.athlete_id is not null and bp.reference_month is not null
             and coalesce(bp.status, '') not in ('DELETED', 'REFUNDED', 'REFUND_REQUESTED', 'CHARGEBACK_REQUESTED')
           group by 1, 2 having count(*) > 1) d
    left join public.athletes a on a.id = d.athlete_id;

  -- 5. Cobrança sem atleta (teste, cobrança manual): conferir uma vez
  insert into pg_temp._recon
  select 'no_athlete:' || bp.asaas_payment_id, 'no_athlete', 'review', bp.asaas_payment_id, 'Cobrança sem atleta',
         coalesce(bp.description, 'Sem descrição') || ' · ' || private.asaas_method_pt(bp.billing_type) || ', ' || private.asaas_status_pt(bp.status),
         bp.value_cents, coalesce(bp.paid_at, bp.due_date), jsonb_build_object('status', bp.status)
    from public.billing_payments bp
   where bp.env = p_env and bp.athlete_id is null and coalesce(bp.status, '') <> 'DELETED'
  on conflict (key) do nothing;

  -- 6. Movimento do extrato sem cobrança conhecida: transferências, saques, contestações, taxas avulsas
  insert into pg_temp._recon
  select 'ledger:' || l.id, 'ledger', 'review', l.id,
         case when l.type ilike '%TRANSFER%' then 'Transferência'
              when l.type ilike '%CHARGEBACK%' then 'Contestação de cartão'
              when l.type ilike '%REFUND%' then 'Estorno'
              when l.type ilike '%FEE%' then 'Taxa do Asaas'
              when l.type ilike '%ANTICIPATION%' then 'Antecipação'
              when l.value_cents < 0 then 'Saída no extrato'
              else 'Entrada no extrato' end,
         coalesce(l.description, l.type), l.value_cents, l.date, jsonb_build_object('type', l.type, 'payment_id', l.payment_id)
    from public.asaas_ledger l
   where l.env = p_env and l.date >= private.asaas_recon_since()
     and not exists (select 1 from public.billing_payments bp where bp.asaas_payment_id = l.payment_id)
  on conflict (key) do nothing;

  -- 7. Saldo do Asaas diferente do último saldo do extrato
  if v_run.balance_cents is not null and v_run.ledger_balance_cents is not null and v_run.balance_cents <> v_run.ledger_balance_cents then
    insert into pg_temp._recon values ('balance', 'balance', 'bad', null, 'Saldo não bate com o extrato',
      'Saldo no Asaas: ' || private.brl(v_run.balance_cents) || ' · pelo extrato: ' || private.brl(v_run.ledger_balance_cents),
      v_run.balance_cents - v_run.ledger_balance_cents, current_date, null);
  end if;

  -- 8. Fila de avisos do Asaas pausada ou desligada
  insert into pg_temp._recon
  select 'webhook:' || coalesce(w ->> 'id', w ->> 'url'), 'webhook', 'bad', w ->> 'id',
         case when (w ->> 'interrupted')::boolean then 'Avisos do Asaas pausados' else 'Avisos do Asaas desligados' end,
         coalesce(w ->> 'name', w ->> 'url') || ' · reative em Integrações → Webhooks, no Asaas' ||
           case when coalesce((w ->> 'penalizedRequestsCount')::int, 0) > 0 then ' · ' || (w ->> 'penalizedRequestsCount') || ' falha(s) de entrega' else '' end,
         null, current_date, w
    from jsonb_array_elements(coalesce(v_run.webhooks, '[]'::jsonb)) w
   where coalesce((w ->> 'interrupted')::boolean, false) or not coalesce((w ->> 'enabled')::boolean, true);

  -- Grava: o que reaparece volta a ficar aberto; o que sumiu fica resolvido. "review" conferido não reabre.
  insert into public.asaas_recon_findings (key, env, kind, severity, ref, title, body, value_cents, occurred_on, data, first_seen_at, last_seen_at)
  select key, p_env, kind, severity, ref, title, body, value_cents, occurred_on, data, v_now, v_now from pg_temp._recon
  on conflict (key) do update set title = excluded.title, body = excluded.body, value_cents = excluded.value_cents, data = excluded.data,
    occurred_on = excluded.occurred_on, last_seen_at = v_now, resolved_at = null,
    reviewed_at = case when public.asaas_recon_findings.severity = 'bad' and public.asaas_recon_findings.resolved_at is not null then null else public.asaas_recon_findings.reviewed_at end;
  get diagnostics v_new = row_count;
  update public.asaas_recon_findings f set resolved_at = v_now
   where f.env = p_env and f.resolved_at is null and not exists (select 1 from pg_temp._recon r where r.key = f.key);
  select count(*) into v_open from public.asaas_recon_findings where env = p_env and resolved_at is null and reviewed_at is null;
  return jsonb_build_object('findings', (select count(*) from pg_temp._recon), 'open', v_open);
end $$;

-- Porta para a função do servidor (só service_role): o PostgREST só enxerga o esquema public
create or replace function public.asaas_recon_apply_job(p_env text, p_run bigint) returns jsonb
language sql volatile security definer set search_path = '' as $$ select private.asaas_recon_apply(p_env, p_run) $$;

-- ─── Saúde do sistema: a conciliação entra nas exceções (sino do Huddle + alerta no celular quando grave) ───
create or replace function private.asaas_recon_exceptions() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb := '[]'::jsonb; item jsonb; v_last timestamptz;
begin
  if not exists (select 1 from public.asaas_recon_runs where env = 'production') then return v; end if;
  select jsonb_build_object('key', 'asaas_recon_bad', 'severity', 'bad', 'owner', 'Financeiro',
      'title', 'Divergências com o Asaas',
      'hint', 'A conciliação diária achou algo que não bate entre o Asaas e o Huddle: veja em Financeiro → Asaas',
      'count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('name', f.title, 'detail', f.body, 'since', f.first_seen_at) order by f.first_seen_at), '[]'::jsonb))
    into item from public.asaas_recon_findings f
   where f.env = 'production' and f.severity = 'bad' and f.resolved_at is null and f.reviewed_at is null;
  v := v || jsonb_build_array(item);
  select jsonb_build_object('key', 'asaas_recon_review', 'severity', 'warn', 'owner', 'Financeiro',
      'title', 'Movimentos do Asaas a conferir',
      'hint', 'Movimentos sem cobrança do Huddle (transferências, taxas, testes): confira uma vez em Financeiro → Asaas',
      'count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('name', f.title, 'detail', f.body, 'since', f.first_seen_at) order by f.first_seen_at), '[]'::jsonb))
    into item from public.asaas_recon_findings f
   where f.env = 'production' and f.severity = 'review' and f.resolved_at is null and f.reviewed_at is null;
  v := v || jsonb_build_array(item);
  select max(finished_at) into v_last from public.asaas_recon_runs where env = 'production' and ok;
  v := v || jsonb_build_array(jsonb_build_object('key', 'asaas_recon_stale', 'severity', 'bad', 'owner', 'Administração',
      'title', 'Conciliação com o Asaas parada',
      'hint', 'A cópia diária do extrato do Asaas não roda com sucesso há mais de 36 horas',
      'count', case when v_last is null or v_last < now() - interval '36 hours' then 1 else 0 end,
      'items', jsonb_build_array(jsonb_build_object('name', 'Última cópia', 'detail',
        coalesce((select left(error, 160) from public.asaas_recon_runs where env = 'production' order by started_at desc limit 1), 'sem erro registrado'), 'since', v_last))));
  return v;
end $$;

do $$
declare v_def text := pg_get_functiondef('private.ops_snapshot'::regproc);
        v_old text := '''exceptions'', private.ops_exceptions())';
        v_new text := '''exceptions'', private.ops_exceptions() || private.asaas_recon_exceptions() /* 105 */)';
begin
  if position('asaas_recon_exceptions' in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '105: trecho das exceções não encontrado em ops_snapshot'; end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- ─── Leitura e conferência pela tela (administração e financeiro) ───
create or replace function private.asaas_recon_guard() returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(private.reenroll_staff_role(), '') not in ('admin', 'finance') then
    raise exception 'Somente a administração e o financeiro veem a conciliação com o Asaas.' using errcode = '42501';
  end if;
end $$;

create or replace function public.asaas_recon_overview(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_from date; v_to date; v_env text := 'production';
begin
  perform private.asaas_recon_guard();
  v_from := date_trunc('month', coalesce(p_month, current_date))::date;
  v_to := (v_from + interval '1 month')::date;
  return jsonb_build_object(
    'last_run', (select to_jsonb(r) from public.asaas_recon_runs r where r.env = v_env order by r.started_at desc limit 1),
    'last_ok', (select max(finished_at) from public.asaas_recon_runs where env = v_env and ok),
    'month', v_from,
    'findings', coalesce((select jsonb_agg(jsonb_build_object('key', f.key, 'kind', f.kind, 'severity', f.severity, 'ref', f.ref, 'title', f.title, 'body', f.body,
        'value_cents', f.value_cents, 'occurred_on', f.occurred_on, 'first_seen_at', f.first_seen_at, 'resolved_at', f.resolved_at, 'reviewed_at', f.reviewed_at,
        'review_note', f.review_note, 'reviewed_by', (select p.full_name from public.profiles p where p.id = f.reviewed_by)) order by f.first_seen_at desc)
      from public.asaas_recon_findings f where f.env = v_env and (f.resolved_at is null or f.resolved_at > now() - interval '30 days')), '[]'::jsonb),
    'ledger', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'date', l.date, 'type', l.type, 'value_cents', l.value_cents, 'balance_cents', l.balance_cents,
        'description', l.description, 'payment_id', l.payment_id, 'athlete', a.full_name, 'athlete_id', bp.athlete_id, 'kind', bp.kind, 'known', bp.id is not null,
        'finding', (select jsonb_build_object('key', f.key, 'reviewed', f.reviewed_at is not null) from public.asaas_recon_findings f where f.key = 'ledger:' || l.id))
        order by l.date desc, l.id desc)
      from public.asaas_ledger l left join public.billing_payments bp on bp.asaas_payment_id = l.payment_id left join public.athletes a on a.id = bp.athlete_id
      where l.env = v_env and l.date >= v_from and l.date < v_to), '[]'::jsonb),
    'totals', (select jsonb_build_object('in', coalesce(sum(value_cents) filter (where value_cents > 0), 0), 'out', coalesce(sum(value_cents) filter (where value_cents < 0), 0),
        'count', count(*)) from public.asaas_ledger where env = v_env and date >= v_from and date < v_to),
    'months', coalesce((select jsonb_agg(distinct date_trunc('month', date)::date) from public.asaas_ledger where env = v_env), '[]'::jsonb));
end $$;

create or replace function public.asaas_recon_review(p_key text, p_note text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.asaas_recon_guard();
  if length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Escreva em poucas palavras o que é este movimento.' using errcode = '22023'; end if;
  update public.asaas_recon_findings set reviewed_at = now(), reviewed_by = auth.uid(), review_note = left(btrim(p_note), 300)
   where key = p_key and reviewed_at is null;
  if not found then raise exception 'Item não encontrado ou já conferido.' using errcode = 'P0002'; end if;
end $$;

create or replace function public.asaas_recon_reopen(p_key text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.asaas_recon_guard();
  update public.asaas_recon_findings set reviewed_at = null, reviewed_by = null, review_note = null where key = p_key;
end $$;

-- A função do servidor confere o perfil antes de rodar a pedido da tela
create or replace function public.asaas_recon_can_run() returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin perform private.asaas_recon_guard(); return true; end $$;

revoke all on function private.asaas_recon_apply(text, bigint), private.asaas_recon_exceptions(), private.asaas_recon_guard() from public, anon, authenticated;
revoke all on function public.asaas_recon_overview(date), public.asaas_recon_review(text, text), public.asaas_recon_reopen(text), public.asaas_recon_can_run() from public, anon;
grant execute on function public.asaas_recon_overview(date), public.asaas_recon_review(text, text), public.asaas_recon_reopen(text), public.asaas_recon_can_run() to authenticated;
revoke all on function public.asaas_recon_apply_job(text, bigint) from public, anon, authenticated;
grant execute on function public.asaas_recon_apply_job(text, bigint) to service_role;

-- ─── Todo dia às 06:00 (Brasília) ───
do $$ begin
  perform cron.unschedule('asaas-reconcile') where exists (select 1 from cron.job where jobname = 'asaas-reconcile');
end $$;
select cron.schedule('asaas-reconcile', '0 9 * * *', $cron$
  select net.http_post(
    url := 'https://hrakdydodcmllwnkmrkg.supabase.co/functions/v1/asaas-reconcile',
    body := '{"trigger":"cron"}'::jsonb,
    timeout_milliseconds := 120000,
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', (select 'Bearer ' || decrypted_secret from vault.decrypted_secrets where name = 'billing_job_token' limit 1)))
  );
$cron$);

commit;
