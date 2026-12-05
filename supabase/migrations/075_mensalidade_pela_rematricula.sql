-- 075 · Mensalidade 2027 gerada pela rematrícula confirmada (função billing-reenroll, agendada na 074)
--
-- Rematrícula concluída e confirmada (taxa paga e pendência de 2026 liberada: confirmed_at) →
--   * mensalidade recorrente no Pix mensal a partir de fevereiro, pelo valor do plano escolhido (reenroll_offers.fee_cents);
--   * cobrança de janeiro = plano − taxa de rematrícula (contrato 2027, item 2.2), própria no Asaas e ligada à mensalidade.
-- Só roda com o interruptor de Mensalidades → Configurações ligado (billing_settings.auto_reenroll_billing, padrão desligado).
-- A administração acompanha em Configurações: geradas, aguardando, com erro (corrige o cadastro e tenta de novo) e incertas
-- (o Asaas pode ter aceitado: confere no Asaas e marca como resolvida).
begin;

alter table public.billing_subscriptions add column if not exists reenrollment_id uuid references public.reenrollments(id) on delete restrict;
create unique index if not exists billing_subscriptions_reenrollment on public.billing_subscriptions(reenrollment_id) where reenrollment_id is not null;

alter table public.reenrollments
  add column if not exists billing_status text,
  add column if not exists billing_error text,
  add column if not exists billing_at timestamptz,
  add column if not exists billing_subscription_id uuid references public.billing_subscriptions(id) on delete set null;
alter table public.reenrollments drop constraint if exists reenrollments_billing_status_check;
alter table public.reenrollments add constraint reenrollments_billing_status_check
  check (billing_status is null or billing_status in ('processando', 'criada', 'erro', 'incerto', 'manual'));

-- Lista da administração: rematrículas concluídas do ciclo da matrícula e a situação da mensalidade de cada uma
create or replace function public.billing_reenroll_billing_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.v2_can('billing', 'view') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'athlete_id', r.athlete_id, 'athlete', a.full_name, 'team', t.name, 'freq', o.freq, 'fee_cents', o.fee_cents,
      'confirmed', r.confirmed_at is not null, 'confirmed_at', r.confirmed_at, 'fee_status', r.fee_status, 'debt_status', r.debt_status,
      'billing_status', r.billing_status, 'billing_error', r.billing_error, 'billing_at', r.billing_at, 'subscription_id', r.billing_subscription_id)
      order by r.billing_status nulls first, a.full_name)
    from public.reenrollments r join public.athletes a on a.id = r.athlete_id
    left join public.reenroll_offers o on o.key = r.offer_key left join public.teams t on t.id = o.team_id
    where r.season = private.billing_enroll_season() and r.status = 'concluida'), '[]'::jsonb);
end $$;
revoke all on function public.billing_reenroll_billing_list() from public, anon;
grant execute on function public.billing_reenroll_billing_list() to authenticated;

-- Tentar de novo (erro corrigido no cadastro) ou marcar como resolvida à mão (incerta conferida no Asaas, ou caso tratado fora)
create or replace function public.billing_reenroll_billing_set(p_reenrollment uuid, p_action text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.reenrollments;
begin
  if not private.v2_can('billing', 'edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select * into r from public.reenrollments where id = p_reenrollment for update;
  if not found then raise exception 'Rematrícula não encontrada.' using errcode = 'P0002'; end if;
  if p_action = 'retry' then
    if r.billing_status is distinct from 'erro' then raise exception 'Só uma geração com erro pode ser tentada de novo.' using errcode = '22023'; end if;
    update public.reenrollments set billing_status = null, billing_error = null, billing_at = now() where id = r.id;
  elsif p_action = 'resolve' then
    if coalesce(r.billing_status, '') not in ('erro', 'incerto') then raise exception 'Só uma geração com erro ou incerta pode ser marcada como resolvida.' using errcode = '22023'; end if;
    if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Explique como foi resolvida.' using errcode = '22023'; end if;
    update public.reenrollments set billing_status = 'manual', billing_error = left(trim(p_note), 300), billing_at = now() where id = r.id;
  else raise exception 'Ação inválida.' using errcode = '22023';
  end if;
  insert into public.billing_audit_log(env, actor, action, athlete_id, detail)
    values ('production', auth.uid(), 'reenroll_billing', r.athlete_id, jsonb_build_object('reenrollment', r.id, 'action', p_action, 'from', r.billing_status, 'note', p_note));
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.billing_reenroll_billing_set(uuid, text, text) from public, anon;
grant execute on function public.billing_reenroll_billing_set(uuid, text, text) to authenticated;

-- Agendamento: a cada 5 minutos, com o mesmo token do billing-reprice (Vault: billing_job_token; ver 074).
-- Com o interruptor desligado, a função só responde "off" e não toca em nada.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname = 'billing-reenroll';
select cron.schedule('billing-reenroll', '*/5 * * * *', $cron$
  select net.http_post(
    url := 'https://hrakdydodcmllwnkmrkg.supabase.co/functions/v1/billing-reenroll',
    body := '{}'::jsonb,
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', (select 'Bearer ' || decrypted_secret from vault.decrypted_secrets where name = 'billing_job_token' limit 1)))
  );
$cron$);

commit;
