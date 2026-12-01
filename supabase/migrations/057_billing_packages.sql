-- 057 · Pacotes de mensalidade adiantada (3 a 11 meses).
-- 1) billing_package_policies: escala de desconto e taxa de saída, versionadas. Cada pacote guarda um snapshot.
-- 2) billing_packages / billing_package_months / billing_package_exits: o pacote, os meses cobertos e os pedidos de saída.
-- 3) billing_portal_packages(): leitura da família (só dos seus atletas). Escrita só pelas funções do servidor.
-- Nada aqui cobra ninguém: a política nasce desligada (enabled=false) até a validação jurídica e o piloto.
begin;

create table public.billing_package_policies (
 id uuid primary key default gen_random_uuid(), version bigint generated always as identity unique,
 policy jsonb not null, created_at timestamptz not null default now(), created_by uuid references auth.users(id)
);

create function private.billing_package_validate_policy(p jsonb) returns void language plpgsql immutable set search_path='' as $$
declare typ text; v numeric; lo integer; hi integer;
begin
 if jsonb_typeof(p) is distinct from 'object' or jsonb_typeof(p->'enabled') is distinct from 'boolean'
 or jsonb_typeof(p->'minMonths') is distinct from 'number' or jsonb_typeof(p->'maxMonths') is distinct from 'number'
 or jsonb_typeof(p->'exitFeePercent') is distinct from 'number' or jsonb_typeof(p->'regretDays') is distinct from 'number'
 or jsonb_typeof(p->'pix') is distinct from 'object' or jsonb_typeof(p->'card') is distinct from 'object' then
  raise exception 'Formato da regra de pacotes inválido'; end if;
 v:=(p->>'minMonths')::numeric; if v<>trunc(v) or v not between 2 and 12 then raise exception 'Mínimo de meses deve estar entre 2 e 12'; end if; lo:=v::integer;
 v:=(p->>'maxMonths')::numeric; if v<>trunc(v) or v not between 2 and 12 then raise exception 'Máximo de meses deve estar entre 2 e 12'; end if; hi:=v::integer;
 if hi<lo then raise exception 'O máximo de meses não pode ser menor que o mínimo'; end if;
 v:=(p->>'exitFeePercent')::numeric; if v not between 0 and 30 or v<>round(v,2) then raise exception 'Taxa de saída deve estar entre 0 e 30%%'; end if;
 v:=(p->>'regretDays')::numeric; if v<>trunc(v) or v not between 7 and 30 then raise exception 'Arrependimento deve ser de 7 a 30 dias'; end if;
 foreach typ in array array['pix','card'] loop
  if jsonb_typeof(p->typ->'start') is distinct from 'number' or jsonb_typeof(p->typ->'step') is distinct from 'number' or jsonb_typeof(p->typ->'cap') is distinct from 'number' then
   raise exception 'Escala de desconto inválida'; end if;
  if (p->typ->>'start')::numeric not between 0 and 30 or (p->typ->>'step')::numeric not between 0 and 5 or (p->typ->>'cap')::numeric not between 0 and 30
   or (p->typ->>'cap')::numeric<(p->typ->>'start')::numeric then raise exception 'Escala de desconto fora dos limites'; end if;
 end loop;
end; $$;
revoke all on function private.billing_package_validate_policy(jsonb) from public,anon,authenticated;

insert into public.billing_package_policies(policy) values
 ('{"enabled":false,"minMonths":3,"maxMonths":11,"exitFeePercent":20,"regretDays":7,"pix":{"start":7,"step":1.5,"cap":13},"card":{"start":5,"step":1,"cap":9}}');
alter table public.billing_package_policies enable row level security;
revoke all on public.billing_package_policies from anon,authenticated;
grant select on public.billing_package_policies to authenticated;
create policy billing_package_policy_read on public.billing_package_policies for select to authenticated using(private.v2_can('billing','view'));
grant all on public.billing_package_policies to service_role;
grant usage,select on sequence public.billing_package_policies_version_seq to service_role;

create function public.billing_package_get_policy() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not private.v2_can('billing','view') then raise exception 'Acesso negado' using errcode='42501'; end if;
 return (select jsonb_build_object('id',id,'version',version,'policy',policy,'created_at',created_at) from public.billing_package_policies order by version desc limit 1);
end; $$;
create function public.billing_package_save_policy(p_policy jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare row public.billing_package_policies;
begin
 if not private.v2_can('billing','edit') then raise exception 'Acesso negado' using errcode='42501'; end if;
 perform private.billing_package_validate_policy(p_policy);
 perform pg_advisory_xact_lock(31057057);
 insert into public.billing_package_policies(policy,created_by) values(p_policy,auth.uid()) returning * into row;
 return jsonb_build_object('id',row.id,'version',row.version,'policy',row.policy);
end; $$;
revoke all on function public.billing_package_get_policy(),public.billing_package_save_policy(jsonb) from public,anon;
grant execute on function public.billing_package_get_policy(),public.billing_package_save_policy(jsonb) to authenticated;

create table public.billing_packages (
 id uuid primary key default gen_random_uuid(),
 env text not null check(env in ('sandbox','production')),
 athlete_id uuid not null references public.athletes(id) on delete restrict,
 customer_id uuid not null references public.billing_customers(id),
 status text not null default 'awaiting_payment' check(status in ('awaiting_payment','active','completed','exit_requested','exited','canceled','expired')),
 method text not null check(method in ('PIX','CREDIT_CARD')),
 start_month date not null check(extract(day from start_month)=1),
 months integer not null check(months between 2 and 12),
 monthly_cents integer not null check(monthly_cents>0),          -- mensalidade de pontualidade na compra
 discount_percent numeric not null check(discount_percent between 0 and 30),
 total_cents integer not null check(total_cents>0),
 policy_version bigint not null references public.billing_package_policies(version),
 policy_snapshot jsonb not null,
 terms_version text not null,
 terms_accepted_at timestamptz not null,
 terms_accepted_by uuid not null references auth.users(id),
 asaas_payment_id text unique,
 paid_at timestamptz,
 replaced_subscription_id uuid references public.billing_subscriptions(id) on delete set null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 -- O total tem de bater com o desconto: o servidor calcula, o banco confere (tolerância de 1 centavo por arredondamento).
 check(abs(total_cents - round(monthly_cents::numeric*months*(1-discount_percent/100)))<=1)
);
create index billing_packages_athlete on public.billing_packages(env,athlete_id,created_at desc);
-- No máximo um pacote vigente por atleta (inclui o aguardando pagamento).
create unique index billing_one_package_per_athlete on public.billing_packages(env,athlete_id) where status in ('awaiting_payment','active','exit_requested');

create table public.billing_package_months (
 package_id uuid not null references public.billing_packages(id) on delete cascade,
 month date not null check(extract(day from month)=1),
 status text not null default 'covered' check(status in ('covered','used','refunded')),
 primary key(package_id,month)
);

create table public.billing_package_exits (
 id uuid primary key default gen_random_uuid(),
 package_id uuid not null references public.billing_packages(id) on delete restrict,
 env text not null check(env in ('sandbox','production')),
 requested_by uuid references auth.users(id) on delete set null,
 requested_at timestamptz not null default now(),
 reason text,
 exemption text check(exemption in ('atestado','mudanca_cidade','turma_extinta','arrependimento')),
 months_used integer not null check(months_used>=0),
 used_cents integer not null check(used_cents>=0),
 balance_cents integer not null check(balance_cents>=0),
 fee_percent numeric not null check(fee_percent between 0 and 30),
 fee_cents integer not null check(fee_cents>=0),
 refund_cents integer not null check(refund_cents>=0),
 status text not null default 'requested' check(status in ('requested','approved','refunded','rejected')),
 decided_by uuid references auth.users(id) on delete set null,
 decided_at timestamptz,
 asaas_refund_ref text,
 check(refund_cents=balance_cents-fee_cents)
);
create unique index billing_one_open_exit on public.billing_package_exits(package_id) where status in ('requested','approved');

alter table public.billing_payments add column package_id uuid references public.billing_packages(id) on delete set null;
create index billing_payments_package on public.billing_payments(package_id) where package_id is not null;

alter table public.billing_audit_log add column package_id uuid references public.billing_packages(id) on delete set null;
alter table public.billing_audit_log drop constraint billing_audit_log_action_check;
alter table public.billing_audit_log add constraint billing_audit_log_action_check check(action in
 ('create','cancel','sync','create_blocked','withdraw_refused','package_purchase','package_activate','package_exit_request','package_exit_approve','package_exit_reject','package_blocked'));

alter table public.billing_packages enable row level security;
alter table public.billing_package_months enable row level security;
alter table public.billing_package_exits enable row level security;
revoke all on public.billing_packages,public.billing_package_months,public.billing_package_exits from anon,authenticated;
grant select on public.billing_packages,public.billing_package_months,public.billing_package_exits to authenticated;
grant all on public.billing_packages,public.billing_package_months,public.billing_package_exits to service_role;
create policy billing_packages_staff on public.billing_packages for select to authenticated using(private.v2_can('billing','view'));
create policy billing_package_months_staff on public.billing_package_months for select to authenticated using(private.v2_can('billing','view'));
create policy billing_package_exits_staff on public.billing_package_exits for select to authenticated using(private.v2_can('billing','view'));

-- Leitura da família: só dos atletas vinculados à conta, sem ids do Asaas nem dados do pagador.
create function public.billing_portal_packages() returns jsonb language sql stable security definer set search_path='' as $$
select jsonb_build_object(
 'policy',(select policy from public.billing_package_policies order by version desc limit 1),
 'packages',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'athlete_id',k.athlete_id,'env',k.env,'status',k.status,'method',k.method,
   'start_month',k.start_month,'months',k.months,'monthly_cents',k.monthly_cents,'discount_percent',k.discount_percent,'total_cents',k.total_cents,
   'fee_percent',k.policy_snapshot->'exitFeePercent','regret_days',k.policy_snapshot->'regretDays','paid_at',k.paid_at,'created_at',k.created_at,
   'covered_months',coalesce((select jsonb_agg(jsonb_build_object('month',m.month,'status',m.status) order by m.month) from public.billing_package_months m where m.package_id=k.id),'[]'::jsonb),
   'exit',(select jsonb_build_object('id',e.id,'status',e.status,'refund_cents',e.refund_cents,'fee_cents',e.fee_cents,'requested_at',e.requested_at)
     from public.billing_package_exits e where e.package_id=k.id order by e.requested_at desc limit 1)) order by k.created_at desc)
  from public.billing_packages k where private.v2_portal_link(k.athlete_id)),'[]'::jsonb)); $$;
revoke all on function public.billing_portal_packages() from public,anon;
grant execute on function public.billing_portal_packages() to authenticated;

-- A função do servidor confere que o pacote é da família antes de usar a chave de serviço (como billing_portal_can_pay).
create function public.billing_portal_can_use_athlete(p_athlete_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.v2_portal_link(p_athlete_id); $$;
revoke all on function public.billing_portal_can_use_athlete(uuid) from public,anon;
grant execute on function public.billing_portal_can_use_athlete(uuid) to authenticated;

commit;
