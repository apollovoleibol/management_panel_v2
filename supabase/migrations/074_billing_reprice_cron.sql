-- 074 · Agenda o billing-reprice: recalcula, uma vez por dia, cada cobrança de mensalidade em aberto (multa, juros e perda do
-- desconto de pontualidade) e atualiza o valor no Asaas. Assim o boleto/Pix da página do Asaas também mostra o valor do dia, e não
-- só o Pix gerado pelo Huddle ou pela Área do atleta. Cada chamada trata até 3 cobranças, então roda a cada 5 minutos.
--
-- Antes de aplicar (feito pela administração, nunca escrito em arquivo):
--   1. Gerar um token aleatório longo.
--   2. Supabase → Edge Functions → Secrets: BILLING_JOB_TOKEN = <token>.
--   3. Supabase → Vault: novo segredo com o nome billing_job_token e o mesmo <token>.
-- Sem o segredo no Vault, a chamada vai sem Authorization e a função responde 401 (nada é alterado).
begin;

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'billing-reprice';
select cron.schedule('billing-reprice', '*/5 * * * *', $cron$
  select net.http_post(
    url := 'https://hrakdydodcmllwnkmrkg.supabase.co/functions/v1/billing-reprice',
    body := '{}'::jsonb,
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', (select 'Bearer ' || decrypted_secret from vault.decrypted_secrets where name = 'billing_job_token' limit 1)))
  );
$cron$);

commit;
