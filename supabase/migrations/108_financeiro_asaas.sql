-- 108 · Financeiro do ciclo 2027 lido do Asaas (10/12/2026)
--
-- Decisão do usuário (10/12/2026): no ciclo 2027 o Financeiro deixa de depender dos relatórios importados do Tecnofit.
-- Tudo vem do Asaas, automaticamente:
--   * cobranças: billing_payments (o aviso do Asaas atualiza na hora) + a cópia de /payments (105) para data de crédito,
--     líquido e cobranças criadas fora do Huddle;
--   * extrato: a cópia de /financialTransactions (105), com saldo;
--   * a cópia passa a rodar de hora em hora (antes, uma vez por dia). A tela também pede uma cópia ao abrir, se a última
--     tiver mais de 15 minutos (a função asaas-reconcile só lê o Asaas).
-- O ciclo 2026 continua com o Tecnofit, como histórico.
begin;

create or replace function public.finance_asaas_feed() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_env text := 'production'; v_since date := private.asaas_recon_since();
begin
  if not (public.finance_has_access() or coalesce(private.reenroll_staff_role(), '') in ('admin', 'finance')) then
    raise exception 'Esta conta não tem acesso ao financeiro.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'synced_at', (select max(finished_at) from public.asaas_recon_runs where env = v_env and ok),
    'last_event_at', (select max(updated_at) from public.billing_payments where env = v_env),
    'balance_cents', (select l.balance_cents from public.asaas_ledger l where l.env = v_env and l.balance_cents is not null order by l.date desc, l.last_seen_at desc, l.id desc limit 1),
    'payments', coalesce((select jsonb_agg(p order by p->>'due' desc) from (
      select jsonb_build_object(
        'id', coalesce(b.asaas_payment_id, c.id),
        'athlete_id', b.athlete_id, 'athlete', a.full_name, 'team', t.name,
        'customer', coalesce(c.customer_name, a.full_name),
        'kind', b.kind, 'is_new', r.is_new, 'subscription', coalesce(b.asaas_subscription_id, c.subscription),
        'description', coalesce(b.description, c.description), 'package', b.package_name, 'reference_month', b.reference_month,
        'status', coalesce(b.status, c.status), 'method', coalesce(b.billing_type, c.billing_type),
        'value_cents', coalesce(b.value_cents, c.value_cents), 'net_cents', coalesce(b.net_cents, c.net_cents),
        'due', coalesce(b.due_date, c.due_date), 'paid', coalesce(b.paid_at, c.payment_date, (c.raw->>'clientPaymentDate')::date),
        'credit', coalesce(c.raw->>'creditDate', c.raw->>'estimatedCreditDate'),
        'refunded_at', case when coalesce(b.status, c.status) like 'REFUND%' then coalesce(c.raw->>'refundedDate', c.raw->>'dateRefunded') end,
        'invoice', coalesce(b.invoice_url, c.raw->>'invoiceUrl'), 'origin', case when b.id is null then 'asaas' else 'huddle' end) p
      from public.billing_payments b
      full join (select * from public.asaas_charges where env = v_env) c on c.id = b.asaas_payment_id
      left join public.athletes a on a.id = b.athlete_id
      left join public.teams t on t.id = a.team_id
      left join public.reenrollments r on c.external_reference like 'reenroll:%' and r.id::text = substr(c.external_reference, 10)
      where coalesce(b.env, v_env) = v_env and (b.id is null or b.asaas_payment_id is not null)
        and coalesce(b.due_date, c.due_date, c.date_created) >= v_since - 62) x), '[]'::jsonb),
    'ledger', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'date', l.date, 'type', l.type, 'value_cents', l.value_cents, 'balance_cents', l.balance_cents,
        'description', l.description, 'payment_id', l.payment_id, 'athlete', a.full_name, 'athlete_id', bp.athlete_id, 'kind', bp.kind) order by l.date desc, l.id desc)
      from public.asaas_ledger l left join public.billing_payments bp on bp.asaas_payment_id = l.payment_id and bp.env = v_env left join public.athletes a on a.id = bp.athlete_id
      where l.env = v_env), '[]'::jsonb));
end $$;
revoke all on function public.finance_asaas_feed() from public, anon;
grant execute on function public.finance_asaas_feed() to authenticated;

-- A cópia do Asaas (só leitura) passa a rodar de hora em hora
do $$ begin
  perform cron.unschedule('asaas-reconcile') where exists (select 1 from cron.job where jobname = 'asaas-reconcile');
end $$;
select cron.schedule('asaas-reconcile', '7 * * * *', $cron$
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
