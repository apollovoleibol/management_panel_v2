-- 128 · Peneira Apollo 2027 (seletiva geral para as equipes; escolinhas não têm seletiva)
-- Página pública peneira.html → função peneira (chave de serviço). O público não lê nem grava nada direto no banco:
-- não há política para anon. A administração acompanha pela página "Peneira 2027" do Huddle (mesma permissão de Atletas).
--   * peneira_days: um dia por grupo (adulto 16/01, base 18/01), com prazo, local, horário, vagas e interruptor de inscrições.
--   * peneira_inscricoes: uma inscrição por atleta (CPF de quem paga + nome + nascimento), Pix de R$ 12 do Asaas
--     (externalReference "peneira:<id>"), situação do e-mail de confirmação e presença no dia.
--   * billing_payments.kind ganha 'peneira' (o Financeiro mostra como "Inscrições na peneira", fora das mensalidades).

create table if not exists public.peneira_days (
  grp text primary key check (grp in ('adulto', 'base')),
  label text not null,
  event_date date not null,
  deadline date not null,
  time_text text check (time_text is null or length(time_text) <= 120),
  location_text text check (location_text is null or length(location_text) <= 240),
  max_slots integer check (max_slots is null or max_slots > 0),
  is_open boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.peneira_days (grp, label, event_date, deadline) values
  ('adulto', 'Adulto', '2027-01-16', '2027-01-15'),
  ('base', 'Categorias de base', '2027-01-18', '2027-01-17')
on conflict (grp) do nothing;

create table if not exists public.peneira_inscricoes (
  id uuid primary key default gen_random_uuid(),
  code integer generated always as identity unique,
  created_at timestamptz not null default now(),
  token_hash text not null,
  respondent text not null check (respondent in ('atleta', 'responsavel')),
  guardian_name text,
  athlete_name text not null check (length(athlete_name) between 5 and 120),
  birth_date date not null,
  phone text not null check (phone ~ '^[0-9]{11}$'),
  cpf text not null check (cpf ~ '^[0-9]{11}$'),
  email text not null check (length(email) <= 160 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  team_id uuid references public.teams(id) on delete set null,
  team_name text not null,
  grp text not null references public.peneira_days(grp),
  position text check (position is null or length(position) <= 40),
  consent_at timestamptz not null,
  status text not null default 'pendente' check (status in ('pendente', 'paga', 'cancelada')),
  asaas_payment_id text unique,
  value_cents integer,
  paid_at timestamptz,
  email_claimed_at timestamptz,
  email_sent_at timestamptz,
  email_error text,
  attendance text check (attendance in ('presente', 'faltou')),
  notes text check (notes is null or length(notes) <= 500),
  updated_at timestamptz not null default now(),
  constraint peneira_guardian check (respondent = 'atleta' or length(coalesce(guardian_name, '')) >= 5)
);
-- Mesmo atleta, mesmo pagador: a segunda tentativa reaproveita a inscrição (e o Pix) em vez de criar outra
create unique index if not exists peneira_inscricoes_unica on public.peneira_inscricoes (cpf, birth_date, lower(athlete_name)) where status <> 'cancelada';
create index if not exists peneira_inscricoes_grp on public.peneira_inscricoes (grp, status);

alter table public.peneira_days enable row level security;
alter table public.peneira_inscricoes enable row level security;
-- Ninguém grava direto: a função peneira usa a chave de serviço. A equipe lê a lista sem CPF nem hash do token (só colunas liberadas).
revoke all on public.peneira_days, public.peneira_inscricoes from anon, authenticated;
grant select, update on public.peneira_days to authenticated;
grant select (id, code, created_at, respondent, guardian_name, athlete_name, birth_date, phone, email, team_id, team_name, grp, position, status,
  value_cents, paid_at, email_sent_at, email_error, attendance, notes, updated_at) on public.peneira_inscricoes to authenticated;

drop policy if exists peneira_days_read on public.peneira_days;
create policy peneira_days_read on public.peneira_days for select to authenticated using (private.v2_can('athletes', 'view'));
drop policy if exists peneira_days_write on public.peneira_days;
create policy peneira_days_write on public.peneira_days for update to authenticated
  using (private.v2_can('athletes', 'edit')) with check (private.v2_can('athletes', 'edit'));
drop policy if exists peneira_inscricoes_read on public.peneira_inscricoes;
create policy peneira_inscricoes_read on public.peneira_inscricoes for select to authenticated using (private.v2_can('athletes', 'view'));

-- Presença e observação: a administração grava só estes dois campos (o resto vem da inscrição e do Asaas)
create or replace function public.peneira_set_attendance(p_id uuid, p_attendance text, p_notes text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not private.v2_can('athletes', 'edit') then raise exception 'Sem permissão para editar a peneira.'; end if;
  if p_attendance is not null and p_attendance not in ('presente', 'faltou') then raise exception 'Presença inválida.'; end if;
  update public.peneira_inscricoes set attendance = p_attendance, notes = nullif(btrim(coalesce(p_notes, '')), ''), updated_at = now()
   where id = p_id and status = 'paga';
  if not found then raise exception 'Inscrição não encontrada ou ainda não paga.'; end if;
end $$;
revoke all on function public.peneira_set_attendance(uuid, text, text) from public, anon;
grant execute on function public.peneira_set_attendance(uuid, text, text) to authenticated;

-- Quem pode reenviar o e-mail de confirmação (a função peneira confere com a sessão de quem pediu)
create or replace function public.peneira_can_edit() returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select private.v2_can('athletes', 'edit') $$;
revoke all on function public.peneira_can_edit() from public, anon;
grant execute on function public.peneira_can_edit() to authenticated;

-- Tipo da cobrança no Financeiro e em Mensalidades
alter table public.billing_payments drop constraint if exists billing_payments_kind_check;
alter table public.billing_payments add constraint billing_payments_kind_check
  check (kind is null or kind in ('mensalidade', 'pacote', 'avulsa', 'rematricula', 'debito', 'matricula', 'peneira'));
update public.billing_payments set kind = 'peneira' where kind is null and asaas_payment_id in (select asaas_payment_id from public.peneira_inscricoes where asaas_payment_id is not null);

-- Conciliação (105): a inscrição na peneira não é "cobrança sem atleta" a conferir. Mesma função da 105, só com o filtro do tipo peneira
-- na regra 5 (create or replace mantém as permissões: só o servidor chama).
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
     and coalesce(bp.kind, '') <> 'peneira' -- 128: inscrição na peneira não tem atleta cadastrado (fica em Peneira 2027)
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
