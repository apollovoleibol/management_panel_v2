-- 070 · Rematrícula: débitos de 2026 pagos pelo próprio formulário (Pix ou cartão, sem multa e sem juros)
--
-- NÃO APLICADA EM PRODUÇÃO. Rode PREFLIGHT_070.sql antes: a migração para (erro) se algum nome da planilha de inadimplentes
-- (BLOQUEADOS_TECNOFIT_ATUALIZADA, 03/12/2026 13:10) não bater com exatamente um atleta ativo.
--   * reenroll_debts: mensalidades de junho a novembro de 2026 em aberto, só o valor-base (sem multa e sem juros). Dezembro fica de fora.
--     Total semeado: R$ 6.105,90.
--   * Quem tem débito aberto não avança na rematrícula (gatilho em reenrollments: etapas e conclusão), nem paga a taxa de R$ 40.
--     Isso vale no banco, não só na tela. Cair o débito (pagamento no Asaas ou 'Sem pendências' no Huddle) libera.
--   * Pagamento: uma cobrança do Asaas por atleta (Pix = valor-base; cartão = valor-base + 3,5%), feita pela função reenroll-pay.
--   * Pagamento confirmado grava debt_status = 'liberado', então a confirmação da rematrícula depende só da taxa de R$ 40.
--   * Atletas fora da lista nascem com debt_status = 'liberado' (padrão da coluna): confirmam sozinhos, com a taxa paga.
begin;

create or replace function private.reenroll_norm_name(p text) returns text language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(lower(translate(coalesce(p, ''), 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn')), '\s+', ' ', 'g')) $$;

create table if not exists public.reenroll_debts (
  id bigserial primary key,
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  name_raw text not null,
  ref_month date not null check (ref_month = date_trunc('month', ref_month)::date),
  amount_cents integer not null check (amount_cents > 0),
  status text not null default 'aberto' check (status in ('aberto', 'pago')),
  paid_at timestamptz,
  payment_id text,
  created_at timestamptz not null default now(),
  unique (athlete_id, ref_month)
);
alter table public.reenroll_debts enable row level security;
revoke all on public.reenroll_debts from anon, authenticated;

create table if not exists public.reenroll_debt_payments (
  asaas_payment_id text primary key,
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  method text not null check (method in ('PIX', 'CREDIT_CARD')),
  base_cents integer not null,
  charged_cents integer not null,
  status text not null default 'pendente' check (status in ('pendente', 'pago', 'cancelado')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists reenroll_debt_payments_athlete on public.reenroll_debt_payments(athlete_id, status);
alter table public.reenroll_debt_payments enable row level security;
revoke all on public.reenroll_debt_payments from anon, authenticated;

-- ─── Semente: planilha de inadimplentes (junho a novembro de 2026, valor-base em centavos) ───
do $seed$
declare v_bad text;
begin
  create temporary table debt_seed(name text, ref_month date, cents integer) on commit drop;
  insert into debt_seed(name, ref_month, cents) values
  ('Angelo Thomazi', '2026-11-01', 9890),
  ('Anna Beatriz Crestani Wognski', '2026-11-01', 17690),
  ('Camila Ramos Pampuch', '2026-11-01', 9890),
  ('Christine Mafuz de Souza', '2026-10-01', 10000),
  ('Christine Mafuz de Souza', '2026-11-01', 9890),
  ('David Ruan Canani Dantas de Paula', '2026-11-01', 9890),
  ('Gabriel dos Santos e Silva', '2026-11-01', 15990),
  ('Gabriel Toledo da Silva', '2026-09-01', 10000),
  ('Gabriel Toledo da Silva', '2026-10-01', 10000),
  ('Gabriel Toledo da Silva', '2026-11-01', 9890),
  ('Giovanna Gabrielli Alberguini', '2026-11-01', 10590),
  ('Gustavo Henrique dos Santos de Melo Miranda', '2026-11-01', 10590),
  ('Gustavo Rocco Cordeiro', '2026-08-01', 10000),
  ('Gustavo Rocco Cordeiro', '2026-09-01', 10000),
  ('Gustavo Rocco Cordeiro', '2026-10-01', 10000),
  ('Gustavo Rocco Cordeiro', '2026-11-01', 9890),
  ('Iago Brandon Maciel da Silva', '2026-09-01', 10000),
  ('Iago Brandon Maciel da Silva', '2026-10-01', 10000),
  ('Iago Brandon Maciel da Silva', '2026-11-01', 9890),
  ('João Francisco', '2026-11-01', 9890),
  ('Julia Gabrielle da Silva', '2026-11-01', 9890),
  ('Leandro Freitas Pires', '2026-11-01', 9890),
  ('Luana Corbani Pracz', '2026-09-01', 10000),
  ('Luana Corbani Pracz', '2026-10-01', 10000),
  ('Luis Felipe Magno Moreira', '2026-08-01', 10000),
  ('Luis Felipe Magno Moreira', '2026-10-01', 10000),
  ('Luis Felipe Magno Moreira', '2026-11-01', 9890),
  ('Maria Vitória Pires da Silva', '2026-07-01', 18990),
  ('Maria Vitória Pires da Silva', '2026-08-01', 18990),
  ('Maria Vitória Pires da Silva', '2026-09-01', 18990),
  ('Maria Vitória Pires da Silva', '2026-10-01', 18990),
  ('Maria Vitória Pires da Silva', '2026-11-01', 18990),
  ('Mariah Hecke Martins', '2026-11-01', 10590),
  ('Matheus Almeida da Luz', '2026-08-01', 10000),
  ('Matheus Almeida da Luz', '2026-09-01', 10000),
  ('Matheus Almeida da Luz', '2026-10-01', 10000),
  ('Matheus Almeida da Luz', '2026-11-01', 9890),
  ('Maycon Alexandre Lagos de Oliveira', '2026-08-01', 10000),
  ('Maycon Alexandre Lagos de Oliveira', '2026-09-01', 10000),
  ('Maycon Alexandre Lagos de Oliveira', '2026-10-01', 10000),
  ('Maycon Alexandre Lagos de Oliveira', '2026-11-01', 9890),
  ('Nathalia Calegalim Rocha', '2026-11-01', 18990),
  ('Nicolas Assman', '2026-11-01', 10990),
  ('Rafael Arcanjo', '2026-09-01', 10000),
  ('Rafael Arcanjo', '2026-10-01', 10000),
  ('Rafael Arcanjo', '2026-11-01', 9890),
  ('Samuel da Silva de Oliveira Junior', '2026-11-01', 10990),
  ('Sophia da Silva Sene', '2026-08-01', 17690),
  ('Sophia da Silva Sene', '2026-09-01', 17690),
  ('Sophia da Silva Sene', '2026-10-01', 17690),
  ('Sophia da Silva Sene', '2026-11-01', 17690);
  -- Ajuste manual: nome da planilha (como está acima) → atleta, para quem tem o cadastro com outro nome. Vazio por padrão.
  create temporary table debt_alias(name text primary key, athlete_id uuid not null) on commit drop;
  -- Conferidos no cadastro de produção em 03/12/2026 (grafias diferentes da planilha). Luana Corbani Pracz está INATIVA: o débito fica
  -- registrado e vale se ela for reativada (inativo não consegue entrar no formulário).
  insert into debt_alias(name, athlete_id) values
    ('Giovanna Gabrielli Alberguini', '35f686a8-ed6f-489e-937a-a61bebb8a41c'), -- duplicada no cadastro (Pré-equipe e Escolinha B): débito da Escolinha B, definido pela administração
    ('Iago Brandon Maciel da Silva', 'b27169a8-ef37-41fe-81bf-ba043bd4a20b'),
    ('Leandro Freitas Pires', '7ed0726e-6a3b-4d49-a852-19a8503af572'),
    ('Luana Corbani Pracz', '18bb3203-1de0-475d-877d-66644a92769b'),
    ('Nathalia Calegalim Rocha', '5d64eee3-e628-4b7d-a4b6-f0423c91b696'),
    ('Nicolas Assman', '42929030-6afb-4e6e-acd6-acb5ba0c5f1c'),
    ('Sophia da Silva Sene', 'c9eeef18-562d-4b19-82b8-88e76e4b329c');

  create temporary table debt_match on commit drop as
    select s.name, coalesce(al.athlete_id, (select a.id from public.athletes a where a.is_active is true and private.reenroll_norm_name(a.full_name) = private.reenroll_norm_name(s.name))) as athlete_id,
           (select count(*) from public.athletes a where a.is_active is true and private.reenroll_norm_name(a.full_name) = private.reenroll_norm_name(s.name)) as n
      from (select distinct name from debt_seed) s left join debt_alias al on al.name = s.name;
  select string_agg(name || case when n = 0 then ' (nenhum atleta ativo)' else ' (' || n || ' atletas com o mesmo nome)' end, '; ') into v_bad
    from debt_match where athlete_id is null or (n <> 1 and not exists (select 1 from debt_alias al where al.name = debt_match.name));
  if v_bad is not null then
    raise exception 'Nomes da planilha de inadimplentes sem correspondência única: %. Corrija o cadastro ou preencha debt_alias nesta migração.', v_bad using errcode = 'P0001';
  end if;
  insert into public.reenroll_debts(athlete_id, name_raw, ref_month, amount_cents)
    select m.athlete_id, s.name, s.ref_month, s.cents from debt_seed s join debt_match m on m.name = s.name
    on conflict (athlete_id, ref_month) do nothing;
  -- A rematrícula de cada inadimplente já existe: a equipe consegue liberar quem pagar fora do Asaas e o painel os mostra
  insert into public.reenrollments(season, athlete_id, debt_status) select distinct private.reenroll_season(), athlete_id, 'pendente' from debt_match on conflict (season, athlete_id) do nothing;
  -- Quem está na lista e já tinha a rematrícula liberada sem ter pago continua bloqueado até quitar (a equipe pode liberar de novo)
  update public.reenrollments r set debt_status = 'pendente'
    where r.season = private.reenroll_season() and r.debt_status = 'liberado' and r.debt_reviewed_at is null and r.athlete_id in (select athlete_id from debt_match);
end $seed$;

-- Atletas FORA da lista de inadimplentes são liberados automaticamente (sem conferência manual da administração).
-- Decisão de 03/12/2026: o débito é o da planilha; quem não consta nela não tem pendência de 2026.
-- Rematrículas já criadas e ainda não revisadas pela equipe passam a 'liberado' (as que a equipe bloqueou com motivo ficam como estão).
alter table public.reenrollments alter column debt_status set default 'liberado';
update public.reenrollments r set debt_status = 'liberado'
  where r.debt_status = 'pendente' and r.debt_reviewed_at is null
    and not exists (select 1 from public.reenroll_debts d where d.athlete_id = r.athlete_id);

-- ─── Regras ───
create or replace function private.reenroll_debt_open_cents(p_athlete uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount_cents), 0)::integer from public.reenroll_debts where athlete_id = p_athlete and status = 'aberto' $$;

-- Bloqueado = débito aberto e sem liberação da administração/financeiro
create or replace function private.reenroll_debt_blocked(p_athlete uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.reenroll_debt_open_cents(p_athlete) > 0
     and not exists (select 1 from public.reenrollments r where r.athlete_id = p_athlete and r.season = private.reenroll_season() and r.debt_status = 'liberado') $$;

-- O que o formulário mostra: meses em aberto (e se tudo já foi pago). Nulo para quem nunca teve débito.
create or replace function private.reenroll_debt_view(p_athlete uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when not exists (select 1 from public.reenroll_debts d where d.athlete_id = p_athlete) then null else jsonb_build_object(
    'blocked', private.reenroll_debt_blocked(p_athlete),
    'open_cents', private.reenroll_debt_open_cents(p_athlete),
    'paid', private.reenroll_debt_open_cents(p_athlete) = 0,
    'deadline', '2027-01-05',
    'months', (select jsonb_agg(jsonb_build_object('month', to_char(d.ref_month, 'YYYY-MM'), 'cents', d.amount_cents, 'status', d.status) order by d.ref_month)
                 from public.reenroll_debts d where d.athlete_id = p_athlete)) end $$;

-- Gatilho: com débito aberto, nenhuma etapa avança e a rematrícula não conclui (recusar e reabrir continuam livres)
create or replace function private.reenroll_debt_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.steps is distinct from old.steps or (new.status = 'concluida' and old.status is distinct from 'concluida'))
     and new.debt_status <> 'liberado' and private.reenroll_debt_open_cents(new.athlete_id) > 0 then
    raise exception 'Há mensalidades de 2026 em aberto. Regularize o débito para continuar a rematrícula.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists reenroll_debt_guard on public.reenrollments;
create trigger reenroll_debt_guard before update on public.reenrollments for each row execute function private.reenroll_debt_guard();

-- ─── Pagamento do débito (chamado só pela função reenroll-pay, com a chave de serviço) ───
create or replace function public.reenroll_debt_context(p_token text, p_athlete uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare a public.athletes; v_minor boolean;
begin
  perform private.reenroll_require(p_token, p_athlete);
  select * into a from public.athletes where id = p_athlete;
  v_minor := private.reenroll_is_minor(a.birth_date);
  return jsonb_build_object('athlete_name', a.full_name, 'open_cents', private.reenroll_debt_open_cents(p_athlete),
    'blocked', private.reenroll_debt_blocked(p_athlete), 'had_debt', exists (select 1 from public.reenroll_debts d where d.athlete_id = p_athlete),
    'payer', case when v_minor then jsonb_build_object('name', a.parent_name, 'cpf', a.parent_cpf, 'email', a.parent_email, 'phone', a.parent_phone)
                  else jsonb_build_object('name', a.full_name, 'cpf', a.cpf, 'email', a.email, 'phone', a.phone) end,
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', p.asaas_payment_id, 'method', p.method, 'base_cents', p.base_cents, 'charged_cents', p.charged_cents) order by p.created_at)
                            from public.reenroll_debt_payments p where p.athlete_id = p_athlete and p.status = 'pendente'), '[]'::jsonb));
end $$;

create or replace function public.reenroll_debt_attach(p_athlete uuid, p_payment_id text, p_method text, p_base integer, p_charged integer) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.reenroll_debt_payments set status = 'cancelado' where athlete_id = p_athlete and status = 'pendente';
  insert into public.reenroll_debt_payments(asaas_payment_id, athlete_id, method, base_cents, charged_cents)
    values (left(p_payment_id, 80), p_athlete, p_method, p_base, p_charged);
end $$;

create or replace function public.reenroll_debt_cancel(p_athlete uuid, p_payment_id text) returns void
language sql volatile security definer set search_path = '' as $$
  update public.reenroll_debt_payments set status = 'cancelado' where athlete_id = p_athlete and asaas_payment_id = p_payment_id and status = 'pendente' $$;

create or replace function public.reenroll_debt_paid(p_athlete uuid, p_payment_id text, p_value_cents integer) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare p public.reenroll_debt_payments; r public.reenrollments;
begin
  select * into p from public.reenroll_debt_payments where asaas_payment_id = p_payment_id and athlete_id = p_athlete for update;
  if p.asaas_payment_id is null then raise exception 'Pagamento não pertence a este atleta.' using errcode = 'P0001'; end if;
  if p_value_cents < p.charged_cents then raise exception 'Valor pago menor que o débito.' using errcode = 'P0001'; end if;
  update public.reenroll_debt_payments set status = 'pago', paid_at = coalesce(paid_at, now()) where asaas_payment_id = p.asaas_payment_id;
  update public.reenroll_debts set status = 'pago', paid_at = now(), payment_id = p.asaas_payment_id where athlete_id = p_athlete and status = 'aberto';
  r := private.reenroll_row(p_athlete);
  update public.reenrollments set debt_status = 'liberado', debt_note = null, debt_reviewed_at = now(), debt_reviewed_by = 'Asaas', updated_at = now() where id = r.id;
  return jsonb_build_object('ok', true);
end $$;

-- ─── Formulário e taxa passam a respeitar o débito ───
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
      'debt', private.reenroll_debt_view(a.id),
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

create or replace function public.reenroll_pay_context(p_token text, p_athlete uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare r public.reenrollments; c jsonb;
begin
  perform private.reenroll_require(p_token, p_athlete);
  if private.reenroll_debt_blocked(p_athlete) then
    raise exception 'Há mensalidades de 2026 em aberto. Regularize o débito para continuar a rematrícula.' using errcode = 'P0001';
  end if;
  r := private.reenroll_row(p_athlete);
  if r.id is null then raise exception 'Rematrícula não encontrada.' using errcode = 'P0001'; end if;
  c := r.contract_data -> 'contratante';
  return jsonb_build_object('reenrollment_id', r.id, 'status', r.status, 'fee_status', r.fee_status, 'fee_paid_at', r.fee_paid_at,
    'asaas_payment_id', r.asaas_payment_id, 'debt_status', r.debt_status, 'debt_note', r.debt_note, 'confirmed', r.confirmed_at is not null,
    'fee_cents', private.reenroll_fee_cents(), 'ready', ((r.steps ? 'termos') and r.contract_data is not null),
    'athlete_name', (select a.full_name from public.athletes a where a.id = p_athlete),
    'payer', jsonb_build_object('name', c ->> 'name', 'cpf', c ->> 'cpf', 'email', c ->> 'email', 'phone', c ->> 'phone'));
end $$;

revoke execute on function public.reenroll_debt_context(text, uuid), public.reenroll_debt_attach(uuid, text, text, integer, integer),
  public.reenroll_debt_cancel(uuid, text), public.reenroll_debt_paid(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.reenroll_debt_context(text, uuid), public.reenroll_debt_attach(uuid, text, text, integer, integer),
  public.reenroll_debt_cancel(uuid, text), public.reenroll_debt_paid(uuid, text, integer) to service_role;

commit;
