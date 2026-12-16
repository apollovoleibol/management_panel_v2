-- 123 · WhatsApp pela API oficial da Meta (app "Arko") — lembretes de mensalidade e alertas de atraso (16/12/2026)
--   · whatsapp_settings: interruptor (off | test | live), números de teste e nomes dos modelos aprovados na Meta.
--     Começa DESLIGADO: nada é enfileirado nem enviado até a administração mudar o modo.
--   · whatsapp_outbox: fila de envio, uma linha por cobrança e etapa (3 dias antes, no dia, 1 e 7 dias depois).
--     A chave única (payment_id, stage) impede mensagem repetida.
--   · whatsapp_optins: aceite ou recusa por telefone. "SAIR" respondido no WhatsApp grava a recusa (função whatsapp-webhook).
--   · whatsapp_inbound: mensagens recebidas, só registro (sem resposta automática nesta versão).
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
  stages text[] not null default array['d-3', 'd0', 'd+1', 'd+7'],
  kinds text[] not null default array['mensalidade'], -- tipos de cobrança (billing_payments.kind) que recebem aviso
  templates jsonb not null default jsonb_build_object(
    'reminder', 'apollo_lembrete_mensalidade',
    'overdue', 'apollo_mensalidade_atraso',
    'language', 'pt_BR'),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
insert into public.whatsapp_settings (singleton) values (true) on conflict do nothing;

-- ─── Fila de envio ───
create table if not exists public.whatsapp_outbox (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.billing_payments(id) on delete cascade,
  athlete_id uuid references public.athletes(id) on delete set null,
  stage text not null check (stage in ('d-3', 'd0', 'd+1', 'd+7')),
  phone text not null,                                -- 55 + DDD + 9 dígitos
  template text not null,
  params jsonb not null,                              -- valores de {{1}}..{{5}} do modelo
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
  unique (payment_id, stage)
);
create index if not exists whatsapp_outbox_queued_idx on public.whatsapp_outbox (created_at) where status = 'queued';
create index if not exists whatsapp_outbox_athlete_idx on public.whatsapp_outbox (athlete_id);

-- ─── Aceite e recusa por telefone ───
create table if not exists public.whatsapp_optins (
  phone_key text primary key,                         -- 55 + DDD + últimos 8 dígitos (o WhatsApp às vezes manda sem o 9)
  phone text not null,
  status text not null check (status in ('in', 'out')),
  source text not null,                               -- 'whatsapp' (resposta), 'portal', 'admin'
  updated_at timestamptz not null default now()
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

-- ─── Acesso: só as funções (service role) escrevem; a administração lê ───
alter table public.whatsapp_settings enable row level security;
alter table public.whatsapp_outbox enable row level security;
alter table public.whatsapp_optins enable row level security;
alter table public.whatsapp_inbound enable row level security;
revoke all on public.whatsapp_settings, public.whatsapp_outbox, public.whatsapp_optins, public.whatsapp_inbound
  from public, anon, authenticated;
grant select on public.whatsapp_settings, public.whatsapp_outbox, public.whatsapp_optins, public.whatsapp_inbound to authenticated;

drop policy if exists whatsapp_settings_admin_read on public.whatsapp_settings;
create policy whatsapp_settings_admin_read on public.whatsapp_settings for select to authenticated using (public.is_admin());
drop policy if exists whatsapp_outbox_admin_read on public.whatsapp_outbox;
create policy whatsapp_outbox_admin_read on public.whatsapp_outbox for select to authenticated using (public.is_admin());
drop policy if exists whatsapp_optins_admin_read on public.whatsapp_optins;
create policy whatsapp_optins_admin_read on public.whatsapp_optins for select to authenticated using (public.is_admin());
drop policy if exists whatsapp_inbound_admin_read on public.whatsapp_inbound;
create policy whatsapp_inbound_admin_read on public.whatsapp_inbound for select to authenticated using (public.is_admin());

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
