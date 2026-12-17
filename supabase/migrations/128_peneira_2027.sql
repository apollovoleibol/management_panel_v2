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
revoke all on public.peneira_days, public.peneira_inscricoes from anon;
grant select, update on public.peneira_days to authenticated;
grant select on public.peneira_inscricoes to authenticated;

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
