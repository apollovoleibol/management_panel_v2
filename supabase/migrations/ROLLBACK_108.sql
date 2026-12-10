-- Desfaz a 108: remove a leitura do Financeiro e volta a cópia do Asaas para uma vez por dia (06:00).
begin;
drop function if exists public.finance_asaas_feed();
do $$ begin
  perform cron.unschedule('asaas-reconcile') where exists (select 1 from cron.job where jobname = 'asaas-reconcile');
end $$;
select cron.schedule('asaas-reconcile', '0 9 * * *', $cron$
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
