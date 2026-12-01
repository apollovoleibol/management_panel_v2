-- 059 · Assinatura que só começa a partir de uma data (matrícula v2)
--
-- NÃO APLICADA EM PRODUÇÃO. A matrícula cobra a primeira mensalidade proporcional na hora; a assinatura mensal
-- precisa começar no mês seguinte ao mês de entrada, mesmo que a família escolha a forma de pagamento no meio do mês.
-- `not_before` guarda a menor data de vencimento permitida (primeiro dia do mês seguinte). Nulo = comportamento de sempre.
begin;

alter table public.billing_subscriptions add column if not exists not_before date;
comment on column public.billing_subscriptions.not_before is 'Menor data de vencimento permitida para o primeiro débito da assinatura (matrícula v2).';

-- A área do atleta passa a receber a data, para explicar quando começa a mensalidade.
create or replace function public.billing_portal_data() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.billing_portal_base_data();
 result:=jsonb_set(result,'{subscriptions}',coalesce((select jsonb_agg(j.value || jsonb_build_object(
  'automatic_mode',s.automatic_mode,
  'not_before',s.not_before,
  'pix_authorization_available',s.automatic_mode='PIX_AUTOMATIC' and coalesce(c.enabled and c.sandbox_validated and c.eligibility='ELIGIBLE',false),
  'pix_authorization_status',a.provider_status,'pix_automatic_ready',coalesce(a.state='ACTIVE' and a.recurrence_confirmed,false),
  'automatic_status',a.state,
  'card_automatic_ready',s.method='CREDIT_CARD' and s.status='active' and s.asaas_subscription_id is not null))
  from jsonb_array_elements(result->'subscriptions') j
  join public.billing_subscriptions s on s.id=(j.value->>'id')::uuid
  left join public.billing_pix_authorizations a on a.subscription_id=s.id and a.env=s.env
  left join public.billing_pix_automatic_config c on c.env=s.env),'[]'::jsonb));
 result:=jsonb_set(result,'{payments}',coalesce((select jsonb_agg(j.value || jsonb_build_object(
  'automatic_debit_status',i.status,
  'automatic_debit_ready',coalesce(a.state='ACTIVE' and a.recurrence_confirmed and i.status='SCHEDULED',false)))
  from jsonb_array_elements(result->'payments') j
  left join lateral(select x.* from public.billing_pix_payment_instructions x
   where x.env=j.value->>'env' and x.asaas_payment_id=j.value->>'asaas_payment_id' order by x.updated_at desc limit 1) i on true
  left join public.billing_pix_authorizations a on a.id=i.authorization_id and a.subscription_id=(j.value->>'subscription_id')::uuid and a.env=j.value->>'env'),'[]'::jsonb));
 return result;
end; $$;
revoke all on function public.billing_portal_data() from public,anon;
grant execute on function public.billing_portal_data() to authenticated;

commit;
