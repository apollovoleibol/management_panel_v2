-- 123 · WhatsApp pela API oficial da Meta (app "Arko") — lembretes de mensalidade e alertas de atraso (16/12/2026)
--   · whatsapp_settings: interruptor (off | test | live), números de teste, etapas, tipos de cobrança, horário e modelos.
--     Editada no Huddle → Finanças → Mensageria (whatsapp_settings_save), com a permissão de Mensalidades.
--     Começa DESLIGADO: nada é enfileirado nem enviado até a administração mudar o modo.
--   · whatsapp_outbox: fila de envio, uma linha por cobrança e etapa (3 dias antes, no dia, 1 e 7 dias depois).
--     A chave única (payment_id, stage) impede mensagem repetida.
--   · whatsapp_optins: aceite ou recusa por telefone. "SAIR" respondido no WhatsApp grava a recusa (função whatsapp-webhook).
--     Com contract_optin (padrão), o contrato 2027 aceito também conta como aceite (cláusula 14.1); recusa registrada vence.
--   · whatsapp_inbound: mensagens recebidas, só registro (sem resposta automática nesta versão).
--   · whatsapp_campaigns: disparos escolhidos pela administração (abertura e fechamento de uniformes, fechamento das
--     horas dos técnicos, resumo mensal para a administração). Começam desligados.
--   · Agenda o whatsapp-send a cada 10 minutos, com o mesmo token do billing-reprice (Vault: billing_job_token).
--
-- Segredos (Supabase → Edge Functions → Secrets, nunca em arquivo):
--   WHATSAPP_TOKEN            token permanente do usuário do sistema (Meta Business → Usuários do sistema)
--   WHATSAPP_PHONE_NUMBER_ID  identificação do número de envio (Meta → app Arko → WhatsApp)
--   WHATSAPP_APP_SECRET       chave secreta do app Arko (Configurações do app → Básico), confere a assinatura do webhook
--   WHATSAPP_VERIFY_TOKEN     texto aleatório, o mesmo digitado em "Verificar token" ao configurar o webhook na Meta
begin;

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ─── Configuração (uma linha só) ───
create table if not exists public.whatsapp_settings (
  singleton boolean primary key default true check (singleton),
  mode text not null default 'off' check (mode in ('off', 'test', 'live')),
  test_numbers text[] not null default '{}',          -- só estes recebem no modo test (55 + DDD + número)
  require_optin boolean not null default true,        -- no modo live, só envia a quem aceitou
  contract_optin boolean not null default true,       -- contrato 2027 aceito conta como aceite (cláusula 14.1 · Comunicações)
  stages text[] not null default array['d-3', 'd0', 'd+1', 'd+7'],   -- contadas do vencimento efetivo (dia útil)
  send_hour_from integer not null default 8 check (send_hour_from between 6 and 21),
  send_hour_to integer not null default 20 check (send_hour_to between 7 and 22),
  kinds text[] not null default array['mensalidade'], -- tipos de cobrança (billing_payments.kind) que recebem aviso
  templates jsonb not null default jsonb_build_object(
    'reminder', 'apollo_lembrete_mensalidade',
    'overdue', 'apollo_mensalidade_atraso',
    'language', 'pt_BR'),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  check (send_hour_to > send_hour_from)
);
insert into public.whatsapp_settings (singleton) values (true) on conflict do nothing;

-- ─── Disparos escolhidos pela administração (além das cobranças) ───
-- Um registro por tipo; os textos e as regras de cada tipo ficam em whatsapp.mjs (CAMPAIGNS). Começam desligados.
create table if not exists public.whatsapp_campaigns (
  kind text primary key check (kind in ('uniform_open', 'uniform_closing', 'coach_hours', 'admin_digest')),
  enabled boolean not null default false,
  day integer not null default 1 check (day between 1 and 31),          -- mensais: dia do mês
  hour integer not null default 9 check (hour between 6 and 21),        -- mensais: a partir de que hora
  lead_days integer not null default 2 check (lead_days between 1 and 15), -- uniformes: dias antes de fechar; horas: prazo
  numbers text[] not null default '{}',                                  -- resumo: números além dos administradores
  template text not null,
  run_requested_at timestamptz,                                          -- "Disparar agora" no Huddle
  run_requested_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
insert into public.whatsapp_campaigns (kind, template, day, lead_days) values
  ('uniform_open', 'apollo_uniformes_abertos', 1, 2),
  ('uniform_closing', 'apollo_uniformes_fechando', 1, 2),
  ('coach_hours', 'apollo_fechamento_horas', 1, 2),
  ('admin_digest', 'apollo_resumo_mensal', 1, 2)
on conflict do nothing;

-- ─── Fila de envio ───
-- Cobrança: payment_id + stage (uma por etapa). Disparo da administração: campaign + run_key (uma por número e rodada).
create table if not exists public.whatsapp_outbox (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid references public.billing_payments(id) on delete cascade,
  athlete_id uuid references public.athletes(id) on delete set null,
  stage text check (stage in ('d-3', 'd0', 'd+1', 'd+7')),
  campaign text references public.whatsapp_campaigns(kind) on delete cascade,
  run_key text,
  recipient_name text,
  phone text not null,                                -- 55 + DDD + 9 dígitos
  template text not null,
  params jsonb not null,                              -- valores de {{1}}..{{n}} do modelo
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'canceled')),
  attempts integer not null default 0,
  wamid text unique,                                  -- identificação da mensagem na Meta
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((payment_id is not null and stage is not null and campaign is null)
      or (campaign is not null and run_key is not null and payment_id is null)),
  unique (payment_id, stage),
  unique (campaign, run_key, phone)
);
create index if not exists whatsapp_outbox_queued_idx on public.whatsapp_outbox (created_at) where status = 'queued';
create index if not exists whatsapp_outbox_athlete_idx on public.whatsapp_outbox (athlete_id);
create index if not exists whatsapp_outbox_campaign_idx on public.whatsapp_outbox (campaign, run_key);

-- ─── Aceite e recusa por telefone ───
create table if not exists public.whatsapp_optins (
  phone_key text primary key,                         -- 55 + DDD + últimos 8 dígitos (o WhatsApp às vezes manda sem o 9)
  phone text not null,
  status text not null check (status in ('in', 'out')),
  source text not null,                               -- 'whatsapp' (resposta), 'portal', 'admin' (Huddle)
  note text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

-- ─── Mensagens recebidas ───
create table if not exists public.whatsapp_inbound (
  id uuid primary key default gen_random_uuid(),
  wamid text unique not null,
  phone text not null,
  name text,
  type text,
  body text,
  raw jsonb not null,
  received_at timestamptz not null default now()
);
create index if not exists whatsapp_inbound_phone_idx on public.whatsapp_inbound (phone, received_at desc);

-- ─── Acesso: mesma permissão de Mensalidades (Huddle → Finanças → Mensageria) ───
-- Leitura: quem vê Mensalidades. Escrita: só pelas funções abaixo (quem edita Mensalidades) e pelas Edge Functions.
alter table public.whatsapp_settings enable row level security;
alter table public.whatsapp_outbox enable row level security;
alter table public.whatsapp_optins enable row level security;
alter table public.whatsapp_inbound enable row level security;
alter table public.whatsapp_campaigns enable row level security;
revoke all on public.whatsapp_settings, public.whatsapp_outbox, public.whatsapp_optins, public.whatsapp_inbound, public.whatsapp_campaigns
  from public, anon, authenticated;
grant select on public.whatsapp_settings, public.whatsapp_outbox, public.whatsapp_optins, public.whatsapp_inbound, public.whatsapp_campaigns to authenticated;

drop policy if exists whatsapp_settings_billing_read on public.whatsapp_settings;
create policy whatsapp_settings_billing_read on public.whatsapp_settings for select to authenticated using (private.v2_can('billing', 'view'));
drop policy if exists whatsapp_outbox_billing_read on public.whatsapp_outbox;
create policy whatsapp_outbox_billing_read on public.whatsapp_outbox for select to authenticated using (private.v2_can('billing', 'view'));
drop policy if exists whatsapp_optins_billing_read on public.whatsapp_optins;
create policy whatsapp_optins_billing_read on public.whatsapp_optins for select to authenticated using (private.v2_can('billing', 'view'));
drop policy if exists whatsapp_inbound_billing_read on public.whatsapp_inbound;
create policy whatsapp_inbound_billing_read on public.whatsapp_inbound for select to authenticated using (private.v2_can('billing', 'view'));
drop policy if exists whatsapp_campaigns_billing_read on public.whatsapp_campaigns;
create policy whatsapp_campaigns_billing_read on public.whatsapp_campaigns for select to authenticated using (private.v2_can('billing', 'view'));

-- Salva as configurações (validadas aqui, não só na tela)
create or replace function public.whatsapp_settings_save(p_settings jsonb)
returns public.whatsapp_settings language plpgsql security definer set search_path = '' as $$
declare v public.whatsapp_settings; v_nums text[]; v_stages text[]; v_kinds text[];
begin
  if not private.v2_can('billing', 'edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select coalesce(array_agg(n), '{}') into v_nums
    from (select (case when length(d) = 11 then '55' || d else d end) as n from (select regexp_replace(x, '\D', '', 'g') as d from jsonb_array_elements_text(coalesce(p_settings->'test_numbers', '[]')) x) d) t where n <> '';
  if exists (select 1 from unnest(v_nums) n where n !~ '^55[1-9][0-9]9[0-9]{8}$') then
    raise exception 'Número de teste inválido: use 55 + DDD + celular com 9 dígitos' using errcode = '22023';
  end if;
  select coalesce(array_agg(x), '{}') into v_stages from jsonb_array_elements_text(coalesce(p_settings->'stages', '[]')) x;
  if exists (select 1 from unnest(v_stages) s where s not in ('d-3', 'd0', 'd+1', 'd+7')) then raise exception 'Etapa inválida' using errcode = '22023'; end if;
  select coalesce(array_agg(x), '{}') into v_kinds from jsonb_array_elements_text(coalesce(p_settings->'kinds', '[]')) x;
  if exists (select 1 from unnest(v_kinds) k where k not in ('mensalidade', 'matricula', 'pacote', 'rematricula', 'avulsa', 'debito')) then
    raise exception 'Tipo de cobrança inválido' using errcode = '22023';
  end if;
  if coalesce(p_settings->>'mode', 'off') = 'test' and cardinality(v_nums) = 0 then
    raise exception 'O modo teste precisa de pelo menos um número de teste' using errcode = '22023';
  end if;
  update public.whatsapp_settings set
    mode = coalesce(p_settings->>'mode', mode),
    test_numbers = v_nums,
    require_optin = coalesce((p_settings->>'require_optin')::boolean, require_optin),
    contract_optin = coalesce((p_settings->>'contract_optin')::boolean, contract_optin),
    stages = v_stages,
    kinds = v_kinds,
    send_hour_from = coalesce((p_settings->>'send_hour_from')::integer, send_hour_from),
    send_hour_to = coalesce((p_settings->>'send_hour_to')::integer, send_hour_to),
    templates = case when jsonb_typeof(p_settings->'templates') = 'object' then templates || (p_settings->'templates') else templates end,
    updated_at = now(), updated_by = (select auth.uid())
  where singleton returning * into v;
  return v;
end $$;

-- Aceite ou recusa registrado pela administração (contrato assinado, pedido presencial…)
create or replace function public.whatsapp_optin_set(p_phone text, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if length(v_phone) = 11 then v_phone := '55' || v_phone; end if;   -- DDD + celular, sem o 55
  if not private.v2_can('billing', 'edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if v_phone !~ '^55[1-9][0-9]9[0-9]{8}$' then raise exception 'WhatsApp inválido' using errcode = '22023'; end if;
  if p_status = 'clear' then
    delete from public.whatsapp_optins where phone_key = left(v_phone, 4) || right(v_phone, 8);
    return;
  end if;
  if p_status not in ('in', 'out') then raise exception 'Situação inválida' using errcode = '22023'; end if;
  insert into public.whatsapp_optins (phone_key, phone, status, source, note, updated_at, updated_by)
    values (left(v_phone, 4) || right(v_phone, 8), v_phone, p_status, 'admin', left(p_note, 200), now(), (select auth.uid()))
    on conflict (phone_key) do update set phone = excluded.phone, status = excluded.status, source = 'admin',
      note = excluded.note, updated_at = now(), updated_by = excluded.updated_by;
end $$;
-- Disparos da administração: configuração e "Disparar agora"
create or replace function public.whatsapp_campaign_save(p_kind text, p_settings jsonb)
returns public.whatsapp_campaigns language plpgsql security definer set search_path = '' as $$
declare v public.whatsapp_campaigns; v_nums text[];
begin
  if not private.v2_can('billing', 'edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select coalesce(array_agg(n), '{}') into v_nums
    from (select (case when length(d) = 11 then '55' || d else d end) as n from (select regexp_replace(x, '\D', '', 'g') as d from jsonb_array_elements_text(coalesce(p_settings->'numbers', '[]')) x) d) t where n <> '';
  if exists (select 1 from unnest(v_nums) n where n !~ '^55[1-9][0-9]9[0-9]{8}$') then
    raise exception 'Número inválido: use 55 + DDD + celular com 9 dígitos' using errcode = '22023';
  end if;
  update public.whatsapp_campaigns set
    enabled = coalesce((p_settings->>'enabled')::boolean, enabled),
    day = coalesce((p_settings->>'day')::integer, day),
    hour = coalesce((p_settings->>'hour')::integer, hour),
    lead_days = coalesce((p_settings->>'lead_days')::integer, lead_days),
    numbers = v_nums,
    template = coalesce(nullif(btrim(p_settings->>'template'), ''), template),
    updated_at = now(), updated_by = (select auth.uid())
  where kind = p_kind returning * into v;
  if v.kind is null then raise exception 'Tipo de disparo inválido' using errcode = '22023'; end if;
  return v;
end $$;

create or replace function public.whatsapp_campaign_run(p_kind text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_at timestamptz := now();
begin
  if not private.v2_can('billing', 'edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if (select mode from public.whatsapp_settings) = 'off' then
    raise exception 'O Arko está desligado: mude o modo em Mensageria → Configurações' using errcode = '22023';
  end if;
  update public.whatsapp_campaigns set run_requested_at = v_at, run_requested_by = (select auth.uid()) where kind = p_kind;
  if not found then raise exception 'Tipo de disparo inválido' using errcode = '22023'; end if;
  return v_at;
end $$;
-- Quem aceitou o contrato 2027 (rematrícula, matrícula do zero ou matrícula pelo chat), para a Mensageria mostrar o aceite
-- pelo contrato. Só leitura, com a permissão de ver Mensalidades; devolve o atleta e o WhatsApp do contratante no aceite.
create or replace function public.whatsapp_contract_signers()
returns table (athlete_id uuid, status text, contract_version text, contract_phone text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.v2_can('billing', 'view') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return query
    select r.athlete_id, r.status::text, r.contract_version, r.contract_data #>> '{contratante,phone}'
      from public.reenrollments r where r.contract_version = 'contrato-2027-v2' and r.status <> 'declinada'
    union all
    select e.athlete_id, e.status::text, e.contract_version, null::text
      from public.enrollments e where e.contract_version = 'contrato-2027-v2' and e.accepted_at is not null and e.status <> 'canceled';
end $$;

revoke all on function public.whatsapp_campaign_save(text, jsonb) from public, anon;
revoke all on function public.whatsapp_campaign_run(text) from public, anon;
grant execute on function public.whatsapp_campaign_save(text, jsonb) to authenticated;
grant execute on function public.whatsapp_campaign_run(text) to authenticated;
revoke all on function public.whatsapp_settings_save(jsonb) from public, anon;
revoke all on function public.whatsapp_optin_set(text, text, text) from public, anon;
grant execute on function public.whatsapp_settings_save(jsonb) to authenticated;
grant execute on function public.whatsapp_optin_set(text, text, text) to authenticated;
revoke all on function public.whatsapp_contract_signers() from public, anon;
grant execute on function public.whatsapp_contract_signers() to authenticated;

-- ─── Agenda: a cada 10 minutos (a função não faz nada com o modo off nem fora de 08h–20h) ───
select cron.unschedule(jobid) from cron.job where jobname = 'whatsapp-send';
select cron.schedule('whatsapp-send', '*/10 * * * *', $cron$
  select net.http_post(
    url := 'https://hrakdydodcmllwnkmrkg.supabase.co/functions/v1/whatsapp-send',
    body := '{}'::jsonb,
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', (select 'Bearer ' || decrypted_secret from vault.decrypted_secrets where name = 'billing_job_token' limit 1)))
  );
$cron$);

commit;
