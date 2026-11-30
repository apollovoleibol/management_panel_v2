-- 056 · Cobrança: limites da política, auditoria e conferência de quem paga.
-- 1) Juros e ajuste por modalidade ganham teto no banco (a multa já era limitada a 2%).
--    Juros: no máximo 1% ao mês em cada faixa. Ajuste por modalidade: de -20% a +10%.
-- 2) billing_audit_log: quem criou, cancelou ou sincronizou cada mensalidade.
--    Escrita só pelo backend; leitura para quem vê a página Mensalidades.
-- 3) Registro da conferência do pagador contra o CPF do atleta ou do responsável.
begin;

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
end; $$;
revoke all on function private.billing_validate_policy(jsonb) from public,anon,authenticated;

alter table public.billing_subscriptions
 add column payer_check text check(payer_check is null or payer_check in ('match','unverified','mismatch')),
 add column payer_override_reason text;

create table public.billing_audit_log (
 id uuid primary key default gen_random_uuid(),
 at timestamptz not null default now(),
 env text not null check(env in ('sandbox','production')),
 actor uuid references auth.users(id) on delete set null,
 action text not null check(action in ('create','cancel','sync','create_blocked','withdraw_refused')),
 athlete_id uuid references public.athletes(id) on delete set null,
 subscription_id uuid references public.billing_subscriptions(id) on delete set null,
 value_cents integer,
 detail jsonb not null default '{}'::jsonb
);
create index billing_audit_actor_day on public.billing_audit_log(env,actor,action,at desc);
create index billing_audit_day on public.billing_audit_log(env,action,at desc);
alter table public.billing_audit_log enable row level security;
revoke all on public.billing_audit_log from anon,authenticated;
grant select on public.billing_audit_log to authenticated;
grant all on public.billing_audit_log to service_role;
create policy billing_audit_staff on public.billing_audit_log for select to authenticated using(private.v2_can('billing','view'));

-- Resumo das últimas horas para o alerta diário e para conferência manual.
create function public.billing_audit_summary(p_hours integer default 24) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not private.v2_can('billing','view') then raise exception 'Acesso negado' using errcode='42501'; end if;
 if p_hours is null or p_hours not between 1 and 720 then raise exception 'Período inválido'; end if;
 return jsonb_build_object('hours',p_hours,'rows',coalesce((
  select jsonb_agg(r order by r.actions desc) from (
   select env,actor,action,count(*) as actions,coalesce(sum(value_cents),0) as value_cents,max(value_cents) as max_value_cents
   from public.billing_audit_log where at>=now()-make_interval(hours=>p_hours) group by env,actor,action) r),'[]'::jsonb));
end; $$;
revoke all on function public.billing_audit_summary(integer) from public,anon;
grant execute on function public.billing_audit_summary(integer) to authenticated;

commit;
